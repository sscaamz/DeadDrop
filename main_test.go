package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHealth(t *testing.T) {
	rec := httptest.NewRecorder()
	health(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != `{"status":"ok"}` {
		t.Fatalf("unexpected health response: %d %q", rec.Code, rec.Body.String())
	}
}

func TestValidRoom(t *testing.T) {
	if !validRoom("0123456789abcdef0123456789abcdef") { t.Fatal("valid room rejected") }
	for _, room := range []string{"", "short", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", "0123456789abcdef0123456789abcdef00"} {
		if validRoom(room) { t.Errorf("invalid room accepted: %q", room) }
	}
}

func TestHubCapacityAndCleanup(t *testing.T) {
	h := newHub()
	room := "0123456789abcdef0123456789abcdef"
	a, b, c := &peer{room: room}, &peer{room: room}, &peer{room: room}
	if err := h.join(a); err != nil { t.Fatal(err) }
	if err := h.join(b); err != nil { t.Fatal(err) }
	if err := h.join(c); err == nil { t.Fatal("third peer should be rejected") }
	h.leave(a)
	if err := h.join(c); err != nil { t.Fatalf("slot was not released: %v", err) }
	h.leave(b)
	h.leave(c)
	if _, ok := h.rooms[room]; ok { t.Fatal("empty room was not removed") }
}
