/**
 * Senha vinda de variavel de ambiente ou digitada: sem espacos nas pontas e sem as aspas que
 * alguns paineis (EasyPanel, docker) entregam como parte do valor quando se escreve SENHA="abc".
 */
export function limparSenha(valor) {
  const t = String(valor ?? '').trim()
  const entreAspas = t.length >= 2 && (t[0] === '"' || t[0] === "'") && t.at(-1) === t[0]
  return entreAspas ? t.slice(1, -1).trim() : t
}
