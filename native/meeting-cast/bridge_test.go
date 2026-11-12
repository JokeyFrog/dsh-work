package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestNativeProtocolAndBrowserRejection(t *testing.T) {
	bridge, err := newBridge("fixture-user")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(bridge.close)
	base := fmt.Sprintf("http://127.0.0.1:%d", bridge.port())
	for _, origin := range []string{"https://evil.invalid", "null", ""} {
		request, _ := http.NewRequest("GET", base+"/hiklinkWonderCastrelease", nil)
		if origin != "" {
			request.Header.Set("Origin", origin)
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != 403 {
			t.Fatalf("unstarted or browser request admitted: %d", response.StatusCode)
		}
	}
	bridge.started.Store(true)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, response, err := websocket.Dial(ctx, base+"/hiklinkWonderCastrelease", &websocket.DialOptions{HTTPHeader: http.Header{"Origin": []string{"https://evil.invalid"}}})
	if err == nil || response.StatusCode != 403 {
		t.Fatal("browser WebSocket was admitted")
	}
	connection, _, err := websocket.Dial(ctx, base+"/hiklinkWonderCastrelease", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer connection.CloseNow()
	for _, expected := range []string{"getUserInfo", "startHikWonderCast"} {
		_, data, err := connection.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var message map[string]any
		if err := json.Unmarshal(data, &message); err != nil {
			t.Fatal(err)
		}
		if message["msgName"] != expected || message["msgType"] != "screenProjection" {
			t.Fatalf("unexpected protocol message: %s", data)
		}
		if expected == "getUserInfo" && message["userInfo"].(map[string]any)["shortName"] != "fixture-user" {
			t.Fatal("username missing")
		}
	}
	if err := <-bridge.ready; err != nil {
		t.Fatal(err)
	}
	second, _, err := websocket.Dial(ctx, base+"/hiklinkWonderCastrelease", nil)
	if err == nil {
		second.CloseNow()
		t.Fatal("second component connection admitted")
	}
	connection.CloseNow()
	select {
	case <-bridge.closed:
	case <-ctx.Done():
		t.Fatal("connection cleanup did not finish")
	}
}
