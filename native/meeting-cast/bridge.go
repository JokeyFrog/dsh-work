package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

type castBridge struct {
	server   *http.Server
	listener net.Listener
	ready    chan error
	closed   chan struct{}
	started  atomic.Bool
	claimed  atomic.Bool
	cancel   context.CancelFunc
}

func newBridge(username string) (*castBridge, error) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	b := &castBridge{listener: listener, ready: make(chan error, 1), closed: make(chan struct{}), cancel: cancel}
	b.server = &http.Server{ReadHeaderTimeout: 5 * time.Second, MaxHeaderBytes: 8192, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil || !net.ParseIP(host).IsLoopback() || r.Method != "GET" || r.URL.Path != "/hiklinkWonderCastrelease" ||
			r.URL.RawQuery != "" || r.Header.Get("Origin") != "" || !b.started.Load() {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		// Invalid HTTP probes must not consume the only native connection.
		if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") || !b.claimed.CompareAndSwap(false, true) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		connection, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
		if err != nil {
			b.claimed.Store(false)
			return
		}
		defer connection.CloseNow()
		defer close(b.closed)
		connection.SetReadLimit(64 << 10)
		messages := []any{
			map[string]any{"msgType": "screenProjection", "msgName": "getUserInfo", "userInfo": map[string]string{"shortName": username, "userName": username, "userEnglishName": username}, "hiklinkInfo": map[string]string{"lang": "zh"}},
			map[string]string{"msgType": "screenProjection", "msgName": "startHikWonderCast"},
		}
		for _, message := range messages {
			data, err := json.Marshal(message)
			if err == nil {
				writeCtx, done := context.WithTimeout(ctx, 5*time.Second)
				err = connection.Write(writeCtx, websocket.MessageText, data)
				done()
			}
			if err != nil {
				b.ready <- err
				return
			}
		}
		b.ready <- nil
		for {
			if _, _, err := connection.Read(ctx); err != nil {
				return
			}
		}
	})}
	go func() {
		if err := b.server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			select {
			case b.ready <- err:
			default:
			}
		}
	}()
	return b, nil
}

func (b *castBridge) port() int { return b.listener.Addr().(*net.TCPAddr).Port }
func (b *castBridge) close()    { b.cancel(); _ = b.server.Close() }
