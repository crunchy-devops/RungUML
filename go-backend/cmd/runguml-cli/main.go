package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
)

// runguml-cli executes agentic workflow commands against a rungUML server.
// Usage:
//   export RUNGUML_URL="http://localhost:3000"
//   export RUNGUML_TOKEN="rgm_..."
//   runguml-cli workflow run validate-all-diagrams
func main() {
	if len(os.Args) < 2 {
		fmt.Println("Usage: runguml-cli <command...>")
		os.Exit(2)
	}
	baseURL := strings.TrimRight(os.Getenv("RUNGUML_URL"), "/")
	if baseURL == "" {
		baseURL = "http://localhost:3000"
	}
	token := os.Getenv("RUNGUML_TOKEN")

	payload, _ := json.Marshal(map[string]string{
		"command": "runguml " + strings.Join(os.Args[1:], " "),
	})

	req, err := http.NewRequest(http.MethodPost, baseURL+"/api/cli/execute", bytes.NewReader(payload))
	if err != nil {
		fmt.Fprintf(os.Stderr, "request error: %v\n", err)
		os.Exit(1)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		fmt.Fprintf(os.Stderr, "connection error: %v\n", err)
		os.Exit(1)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(resp.Body)
	var result struct {
		ExitCode int    `json:"exitCode"`
		Output   string `json:"output"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		fmt.Println(string(body))
		os.Exit(1)
	}
	fmt.Println(result.Output)
	os.Exit(result.ExitCode)
}
