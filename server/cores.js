/**
 * Cor da tinta de uma ordem. O Nomus nao tem campo de cor: ela vem escrita no texto livre das
 * informacoes adicionais do produto (ex.: "Pintura externa branca", "BANCO INTERNO E GRAFITE
 * EXTERNA"). Aqui so se reconhecem os nomes (e alguns codigos RAL) citados no texto.
 */
const CORES = [
  // "cinza grafite" e "marrom ceramica" sao uma cor so: vem antes das palavras soltas.
  ['Grafite', /\b(CINZA\s+)?GRAFIT[EI]?\b|\bRAL\W*7024\b/g],
  ['Cerâmica', /\b(MARROM\s+)?CERAMICA?\b|\bCERAMICO\b|\bRAL\W*8023\b/g],
  // "BANCO" e o erro de digitacao comum de "branco".
  ['Branco', /\bB?RANC[OA]S?\b|\bBANC[OA]\b|\bRAL\W*9003\b/g],
  ['Preto', /\bPRET[OA]S?\b|\bRAL\W*9005\b/g],
  ['Cinza', /\bCINZA\b|\bRAL\W*7035\b/g],
  ['Vermelho', /\bVERMELH[OA]\b|\bRAL\W*3002\b/g],
  ['Azul', /\bAZUL\b/g],
  ['Verde', /\bVERDE\b|\bRAL\W*6002\b/g],
  ['Marrom', /\bMARRO[MN]\b/g],
  ['Bege', /\bBEGE\b/g],
  ['Amarelo', /\bAMAREL[OA]\b/g],
  ['Laranja', /\bLARANJA\b|\bRAL\W*2009\b/g],
  ['Corten', /\bCORTEN\b/g],
]

/** Cores citadas no texto, na ordem em que aparecem, sem repetir. */
export function coresDaTinta(texto) {
  let resto = String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
  const achadas = []
  for (const [nome, padrao] of CORES) {
    // Apaga o trecho reconhecido (mesmo tamanho), pra "cinza grafite" nao contar tambem como cinza.
    resto = resto.replace(padrao, (trecho, ...args) => {
      achadas.push({ nome, posicao: args.at(-2) })
      return ' '.repeat(trecho.length)
    })
  }
  return [...new Set(achadas.sort((a, b) => a.posicao - b.posicao).map((c) => c.nome))]
}
