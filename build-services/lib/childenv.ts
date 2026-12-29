import { dlopen } from "bun:ffi"

/**
 * What a build may know about the machine it runs on.
 *
 * An install or a build runs code this service didn't write: a pasted
 * repository's scripts, a package's, or a command the AI chose. The worker's
 * own environment holds the database, storage and AI credentials, so a child
 * process gets a short list of ordinary variables instead of a copy of it.
 *
 * This is not a sandbox. A build still has the network and this container's
 * user; it no longer has the keys.
 */
const ALLOWED = new Set([
	"PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TZ", "TERM", "TMPDIR", "TMP", "TEMP",
	"NODE_ENV", "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR",
	"HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
	// Windows can't start a shell or find npm's folders without these.
	"SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
	"PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"
])
const isAllowed = (name: string) => {
	const upper = name.toUpperCase()
	if (ALLOWED.has(upper) || upper.startsWith("LC_")) return true
	// npm's settings (its cache, a registry mirror), never its logins.
	return upper.startsWith("NPM_CONFIG_") && !/AUTH|TOKEN|PASSWORD|USERNAME|EMAIL|OTP|KEY|CERT/.test(upper)
}

export function childEnv(extra: Record<string, string | undefined> = {}, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {}
	for (const [name, value] of Object.entries(source)) if (value !== undefined && isAllowed(name)) env[name] = value
	return { ...env, ...extra }
}

/**
 * Linux shows a process's starting environment to every other process of the
 * same user, in /proc/<pid>/environ, and builds run as the same user. Marking
 * this one non-dumpable closes that. Returns whether it worked; elsewhere
 * (macOS, Windows, a libc without prctl) there is nothing to close or no way to.
 */
export function hideOwnEnvironment(): boolean {
	if (process.platform !== "linux") return false
	const PR_SET_DUMPABLE = 4
	for (const libc of ["libc.so.6", "libc.so"]) {
		try {
			const { symbols } = dlopen(libc, { prctl: { args: ["int", "u64", "u64", "u64", "u64"], returns: "int" } })
			return symbols.prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) === 0
		} catch { /* try the next name */ }
	}
	return false
}
