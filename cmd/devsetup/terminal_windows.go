package main

import (
	"os"
	"syscall"
)

// isTerminal: stdin es una consola real (NUL o una tuberia no lo son, aunque
// NUL se reporte como dispositivo de caracteres).
func isTerminal() bool {
	var mode uint32
	return syscall.GetConsoleMode(syscall.Handle(os.Stdin.Fd()), &mode) == nil
}
