package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func fixtureArchive(t *testing.T, extra string) []byte {
	t.Helper()
	var buffer bytes.Buffer
	archive := zip.NewWriter(&buffer)
	for _, name := range requiredFiles {
		writer, err := archive.Create("./win32/HikWonderCast/" + name)
		if err != nil {
			t.Fatal(err)
		}
		data := []byte("fixture DLL")
		if name == "HikWonderCast.exe" {
			data = make([]byte, 70)
			copy(data, "MZ")
			binary.LittleEndian.PutUint32(data[60:64], 64)
			copy(data[64:], "PE\x00\x00")
			binary.LittleEndian.PutUint16(data[68:], 0x14c)
		}
		if _, err := writer.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if extra != "" {
		writer, err := archive.Create(extra)
		if err != nil {
			t.Fatal(err)
		}
		writer.Write([]byte("invalid"))
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestExtractCompleteComponent(t *testing.T) {
	root := t.TempDir()
	if err := extractPayload(fixtureArchive(t, ""), root); err != nil {
		t.Fatal(err)
	}
	for _, name := range requiredFiles {
		if _, err := os.Stat(filepath.Join(root, name)); err != nil {
			t.Fatal(err)
		}
	}
	if err := verifyPayload([]byte("tampered")); err == nil {
		t.Fatal("tampered payload accepted")
	}
}

func TestRejectUnsafeArchives(t *testing.T) {
	for _, name := range []string{"../escape", "win32/HikWonderCast/../../escape", "win32/HikWonderCast/NUL.txt", "win32/HikWonderCast/Qt5Core.dll", "win32/HikWonderCast/name.", "win32/HikWonderCast/c:\\escape"} {
		t.Run(name, func(t *testing.T) {
			if err := extractPayload(fixtureArchive(t, name), t.TempDir()); err == nil {
				t.Fatal("unsafe archive accepted")
			}
		})
	}
}

func TestVerifiedReleasePayload(t *testing.T) {
	file := os.Getenv("CAST_TEST_PAYLOAD")
	if file == "" {
		t.Skip("real component archive not supplied")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := verifyPayload(data); err != nil {
		t.Fatal(err)
	}
	if err := extractPayload(data, t.TempDir()); err != nil {
		t.Fatal(err)
	}
}
