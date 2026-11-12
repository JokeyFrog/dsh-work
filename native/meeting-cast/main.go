package main

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"time"
)

var launcherVersion = "development"

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--version" {
		fmt.Println(launcherVersion)
		return
	}
	if err := run(); err != nil {
		showError(err.Error())
		os.Exit(1)
	}
}

func run() error {
	if err := verifyPayload(payload); err != nil {
		return err
	}
	if runtime.GOOS != "windows" {
		return fmt.Errorf("此投屏程序适用于 Windows 10/11")
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		return fmt.Errorf("无法找到当前用户的临时目录: %w", err)
	}
	root := filepath.Join(cache, "AMR", "MeetingCast")
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	logFile, err := os.CreateTemp(root, "launch-*.log")
	if err != nil {
		return err
	}
	defer logFile.Close()
	logger := log.New(logFile, "", log.LstdFlags)
	logger.Printf("MeetingCast %s; component %s", launcherVersion, componentVersion)
	if err := runComponent(root, logger); err != nil {
		logger.Print(err)
		return fmt.Errorf("%v\n\n诊断日志：%s", err, logFile.Name())
	}
	return nil
}

func runComponent(root string, logger *log.Logger) error {
	directory, err := os.MkdirTemp(root, "run-")
	if err != nil {
		return err
	}
	defer func() {
		if err := os.RemoveAll(directory); err != nil {
			logger.Printf("组件目录保留用于排查：%s", directory)
		}
	}()
	if err := extractPayload(payload, directory); err != nil {
		return fmt.Errorf("准备投屏组件失败: %w", err)
	}
	if err := os.WriteFile(filepath.Join(directory, "ThirdPartyNotices.txt"), notices, 0600); err != nil {
		return err
	}
	username := "user"
	if current, err := user.Current(); err == nil && current.Username != "" {
		username = current.Username
	}
	bridge, err := newBridge(username)
	if err != nil {
		return fmt.Errorf("无法建立本机投屏连接: %w", err)
	}
	defer bridge.close()
	command := exec.Command(filepath.Join(directory, "HikWonderCast.exe"), fmt.Sprintf("hiklinkWonderCastrelease_%d", bridge.port()), "release", componentVersion)
	command.Dir = directory
	stop, err := startOwned(command)
	if err != nil {
		return fmt.Errorf("无法启动投屏程序: %w", err)
	}
	defer stop()
	bridge.started.Store(true)
	exited := make(chan error, 1)
	done := make(chan struct{})
	go func() { defer close(done); exited <- command.Wait() }()
	defer func() {
		stop()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
		}
	}()
	timer := time.NewTimer(20 * time.Second)
	defer timer.Stop()
	select {
	case err := <-bridge.ready:
		if err != nil {
			return fmt.Errorf("投屏组件连接失败: %w", err)
		}
	case err := <-exited:
		return fmt.Errorf("投屏组件在启动完成前退出: %v", err)
	case <-timer.C:
		return fmt.Errorf("等待投屏组件超时，请检查 Windows 是否已允许运行该程序")
	}
	logger.Print("本机投屏窗口已请求打开")
	select {
	case err := <-exited:
		if err != nil {
			return fmt.Errorf("投屏组件异常退出: %w", err)
		}
		return nil
	case <-bridge.closed:
		select {
		case err := <-exited:
			if err == nil {
				return nil
			}
			return fmt.Errorf("投屏组件异常退出: %w", err)
		case <-time.After(time.Second):
			return fmt.Errorf("本机投屏连接已断开，请重新打开程序")
		}
	}
}
