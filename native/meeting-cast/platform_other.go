//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
)

func startOwned(command *exec.Cmd) (func(), error) {
	return nil, fmt.Errorf("投屏组件仅支持 Windows")
}

func showError(message string) { fmt.Fprintln(os.Stderr, message) }
