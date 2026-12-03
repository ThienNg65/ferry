export function shellEscape(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function shellOctalEscape(value: string): string {
  return Array.from(Buffer.from(value, 'utf8'), (byte) =>
    `\\0${byte.toString(8).padStart(3, '0')}`
  ).join('')
}

export function buildPosixShCommand(scriptBody: string, vars: Record<string, string>): string {
  const assignments = Object.entries(vars).map(([name, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      throw new Error(`Invalid shell variable name: ${name}`)
    }
    const encoded = shellOctalEscape(value)
    return `${name}=$(printf %b "${encoded}"; printf .); ${name}=\${${name}%.}`
  })
  const fullScript = [...assignments, scriptBody].join('; ')
  return `/bin/sh -c '${fullScript}'`
}
