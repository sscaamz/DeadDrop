FROM golang:1.22-alpine AS build
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/deaddrop .

FROM alpine:3.20
RUN addgroup -S deaddrop && adduser -S -G deaddrop deaddrop
WORKDIR /app
COPY --from=build /out/deaddrop /app/deaddrop
COPY --chown=deaddrop:deaddrop static /app/static
USER deaddrop
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/app/deaddrop"]
