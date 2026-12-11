package main

// macOS: no probado. Se usa Wails (WKWebView); requiere las Command Line Tools.
func platformChecks() []*Check {
	return []*Check{
		{
			Name: "Xcode Command Line Tools",
			Probe: func() (bool, string) {
				out, err := output("xcode-select", "-p")
				if err != nil {
					return false, "no instaladas"
				}
				return true, trimLine(out)
			},
			//*xcode-select --install abre un dialogo del sistema: no es desatendido.
			Manual: func() string { return "xcode-select --install" },
		},
		wailsCheck(),
	}
}

func platformProjectSetup() bool { return true }

func trimLine(s string) string {
	for len(s) > 0 && (s[len(s)-1] == '\n' || s[len(s)-1] == '\r') {
		s = s[:len(s)-1]
	}
	return s
}
