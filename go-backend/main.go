package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Diagram struct {
	ID          string          `json:"id"`
	Slug        string          `json:"slug"`
	Name        string          `json:"name"`
	DiagramType string          `json:"type"`
	Source      string          `json:"source"`
	Metadata    json.RawMessage `json:"metadata"`
	Version     int             `json:"version"`
	UpdatedBy   string          `json:"updatedBy"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

type Hub struct {
	mu      sync.RWMutex
	clients map[*websocket.Conn]bool
}

func (h *Hub) Broadcast(eventType string, payload any) {
	msg, err := json.Marshal(map[string]any{
		"type":      eventType,
		"payload":   payload,
		"timestamp": time.Now().UTC().Format(time.RFC3339),
	})
	if err != nil {
		return
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for conn := range h.clients {
		_ = conn.WriteMessage(websocket.TextMessage, msg)
	}
}

func main() {
	ctx := context.Background()
	dsn := os.Getenv("POSTGRES_DSN")
	if dsn == "" {
		log.Fatal("POSTGRES_DSN must be set in environment")
	}

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		log.Fatalf("postgres connect failed: %v", err)
	}
	defer pool.Close()

	hub := &Hub{clients: make(map[*websocket.Conn]bool)}
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}

	mux := http.NewServeMux()

	// Parameterized PostgreSQL JSONB query for diagrams
	mux.HandleFunc("GET /api/diagrams", func(w http.ResponseWriter, r *http.Request) {
		rows, err := pool.Query(r.Context(), `
			SELECT id::text, slug, name, diagram_type, source_puml, metadata, version, updated_by, updated_at
			FROM diagrams ORDER BY updated_at DESC`)
		if err != nil {
			http.Error(w, "query failed", http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		var out []Diagram
		for rows.Next() {
			var d Diagram
			if err := rows.Scan(&d.ID, &d.Slug, &d.Name, &d.DiagramType, &d.Source, &d.Metadata, &d.Version, &d.UpdatedBy, &d.UpdatedAt); err == nil {
				out = append(out, d)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"diagrams": out})
	})

	// Update diagram JSONB payload and fan out WebSocket delta
	mux.HandleFunc("PUT /api/diagrams/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		var body struct {
			Name     string          `json:"name"`
			Source   string          `json:"source"`
			Metadata json.RawMessage `json:"metadata"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, "invalid json", http.StatusBadRequest)
			return
		}

		var updated Diagram
		err := pool.QueryRow(r.Context(), `
			UPDATE diagrams
			SET name = COALESCE(NULLIF($2, ''), name),
			    source_puml = $3,
			    metadata = COALESCE($4::jsonb, metadata),
			    version = version + 1,
			    updated_at = NOW()
			WHERE id::text = $1
			RETURNING id::text, slug, name, diagram_type, source_puml, metadata, version, updated_by, updated_at`,
			id, body.Name, body.Source, body.Metadata,
		).Scan(&updated.ID, &updated.Slug, &updated.Name, &updated.DiagramType, &updated.Source, &updated.Metadata, &updated.Version, &updated.UpdatedBy, &updated.UpdatedAt)
		if err != nil {
			http.Error(w, "update failed", http.StatusNotFound)
			return
		}

		hub.Broadcast("diagram:updated", updated)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"diagram": updated})
	})

	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		hub.mu.Lock()
		hub.clients[conn] = true
		hub.mu.Unlock()
		defer func() {
			hub.mu.Lock()
			delete(hub.clients, conn)
			hub.mu.Unlock()
			_ = conn.Close()
		}()
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				break
			}
		}
	})

	addr := ":8080"
	log.Printf("rungUML Go core server listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}
