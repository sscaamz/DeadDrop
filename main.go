package main

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	maxSignalBytes = 1 << 20
	writeWait = 10 * time.Second
	pongWait = 60 * time.Second
)

type peer struct {
	conn *websocket.Conn
	mu sync.Mutex
	room string
}

type hub struct {
	mu sync.Mutex
	rooms map[string]map[*peer]struct{}
}

func newHub() *hub { return &hub{rooms: make(map[string]map[*peer]struct{})} }

func (h *hub) join(p *peer) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	room := h.rooms[p.room]
	if room == nil {
		room = make(map[*peer]struct{})
		h.rooms[p.room] = room
	}
	if len(room) >= 2 { return errors.New("room is full") }
	existingPeers := make([]*peer, 0, len(room))
	for existing := range room {
		existingPeers = append(existingPeers, existing)
	}
	room[p] = struct{}{}
	for _, existing := range existingPeers {
		if existing.conn == nil {
			continue
		}
		existing.mu.Lock()
		_ = existing.conn.SetWriteDeadline(time.Now().Add(writeWait))
		_ = existing.conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"peer-joined"}`))
		existing.mu.Unlock()
	}
	return nil
}

func (h *hub) leave(p *peer) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if room := h.rooms[p.room]; room != nil {
		delete(room, p)
		if len(room) == 0 { delete(h.rooms, p.room) }
	}
}

func (h *hub) relay(sender *peer, payload []byte) {
	h.mu.Lock()
	recipients := make([]*peer, 0, 1)
	for p := range h.rooms[sender.room] {
		if p != sender { recipients = append(recipients, p) }
	}
	h.mu.Unlock()
	for _, recipient := range recipients {
		recipient.mu.Lock()
		_ = recipient.conn.SetWriteDeadline(time.Now().Add(writeWait))
		err := recipient.conn.WriteMessage(websocket.TextMessage, payload)
		recipient.mu.Unlock()
		if err != nil { log.Printf("signaling write failed: %v", err) }
	}
}

func validRoom(room string) bool {
	if len(room) != 32 { return false }
	for _, c := range room {
		if !(c >= '0' && c <= '9') && !(c >= 'a' && c <= 'f') { return false }
	}
	return true
}

func (h *hub) signal(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet { http.Error(w, "method not allowed", http.StatusMethodNotAllowed); return }
	room := strings.ToLower(r.URL.Query().Get("room"))
	if !validRoom(room) { http.Error(w, "invalid room", http.StatusBadRequest); return }
	upgrader := websocket.Upgrader{
		ReadBufferSize: 1024,
		WriteBufferSize: 1024,
		CheckOrigin: func(r *http.Request) bool {
			origin := r.Header.Get("Origin")
			return origin == "" || strings.EqualFold(origin, "http://"+r.Host) || strings.EqualFold(origin, "https://"+r.Host)
		},
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil { return }
	p := &peer{conn: conn, room: room}
	if err := h.join(p); err != nil {
		_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"error","message":"This room already has two participants."}`))
		_ = conn.Close()
		return
	}
	defer func() { h.leave(p); _ = conn.Close() }()
	conn.SetReadLimit(maxSignalBytes)
	_ = conn.SetReadDeadline(time.Now().Add(pongWait))
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(pongWait)) })
	done := make(chan struct{})
	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()
	defer close(done)
	go func() {
		for {
			select {
			case <-ticker.C:
				p.mu.Lock()
				_ = p.conn.SetWriteDeadline(time.Now().Add(writeWait))
				err := p.conn.WriteMessage(websocket.PingMessage, nil)
				p.mu.Unlock()
				if err != nil {
					_ = p.conn.Close()
					return
				}
			case <-done:
				return
			}
		}
	}()
	for {
		kind, payload, err := conn.ReadMessage()
		if err != nil { break }
		if kind != websocket.TextMessage || len(payload) == 0 { continue }
		var message struct { Type string `json:"type"` }
		if json.Unmarshal(payload, &message) != nil { continue }
		switch message.Type {
		case "offer", "answer", "candidate":
			h.relay(p, payload)
		}
	}
}

func health(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet { http.Error(w, "method not allowed", http.StatusMethodNotAllowed); return }
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"status":"ok"}`))
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		next.ServeHTTP(w, r)
	})
}

func main() {
	port := os.Getenv("PORT")
	if port == "" { port = "8080" }
	h := newHub()
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", health)
	mux.HandleFunc("/signal", h.signal)
	mux.Handle("/", http.FileServer(http.Dir("static")))
	server := &http.Server{Addr: ":" + port, Handler: securityHeaders(mux), ReadHeaderTimeout: 10 * time.Second}
	log.Printf("DeadDrop listening on :%s", port)
	log.Fatal(server.ListenAndServe())
}
