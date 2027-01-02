// A secret's name: an environment variable's, so that bash can use it as it is.

export const NAME = /^[A-Z][A-Z0-9_]*$/;
/** What a shell or a program would misread if a secret took its place. */
const RESERVED =
	/^(PATH|HOME|PWD|OLDPWD|SHELL|USER|LOGNAME|IFS|ENV|BASH.*|LD_.*|DYLD_.*|NODE_OPTIONS|TMPDIR|TERM|LANG|LC_.*)$/;

/** `text` as a secret's name ("sudo-password": SUDO_PASSWORD); none if nothing usable is left of it. */
export function secretName(text: string): string | undefined {
	const name = text
		.trim()
		.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, "_")
		.replace(/^[_0-9]+|_+$/g, "");
	return NAME.test(name) && !RESERVED.test(name) ? name : undefined;
}
