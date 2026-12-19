const SECRET_PATTERNS = [
	/sk-ant-[A-Za-z0-9_-]{10,}/g,
	/gh[pousr]_[A-Za-z0-9]{20,}/g,
	/github_pat_[A-Za-z0-9_]{20,}/g,
	// The whole block; to the end of the text if its END line is missing.
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$(?![\s\S]))/g,
];

/**
 * Removes the given secrets and anything shaped like an Anthropic key, a
 * GitHub token or a private key. Applied to everything posted, whatever the
 * model wrote. Secrets shorter than 8 characters are ignored, since
 * replacing them would mangle ordinary text.
 */
export function redact(text: string, secrets: readonly string[]): string {
	let out = text;
	for (const s of secrets) {
		if (s.length >= 8) out = out.replaceAll(s, "[redacted]");
	}
	for (const pattern of SECRET_PATTERNS) {
		out = out.replace(pattern, "[redacted]");
	}
	return out;
}
