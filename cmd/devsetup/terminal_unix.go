//go:build linux || darwin

package main

import (
	"os"
	"syscall"
	"unsafe"
)

// isTerminal: stdin es una TTY real (/dev/null tambien es un dispositivo de
// caracteres, pero no responde a la consulta de atributos de terminal).
func isTerminal() bool {
	var termios syscall.Termios
	_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, os.Stdin.Fd(), ioctlGetTermios, uintptr(unsafe.Pointer(&termios)))
	return errno == 0
}
