/**
 * Codigo de barras Code 128 (conjunto B: letras, numeros e simbolos ASCII), sem biblioteca.
 * Usado nas etiquetas do almoxarifado: o leitor de codigo de barras "digita" o codigo do item
 * (ex.: FIX-012) como se fosse teclado, igual as etiquetas de OS.
 *
 * Cada simbolo sao 6 larguras alternadas barra/espaco (soma 11 modulos); o de parada tem 7
 * (soma 13). Tabela padrao do Code 128, valores 0 a 106.
 */

export const PADROES = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]
const INICIO_B = 104
const PARADA = 106

/** Valores dos simbolos (inicio B, dados, digito verificador, parada) de um texto ASCII. */
export function simbolosCode128B(texto) {
  const valores = [...String(texto)].map((ch) => {
    const c = ch.charCodeAt(0)
    if (c < 32 || c > 126) throw new Error(`Caractere não suportado no código de barras: "${ch}"`)
    return c - 32
  })
  const verificador = valores.reduce((soma, v, i) => soma + v * (i + 1), INICIO_B) % 103
  return [INICIO_B, ...valores, verificador, PARADA]
}

/** Larguras em modulos, alternando barra/espaco a partir de uma barra. */
export function largurasCode128(texto) {
  return simbolosCode128B(texto).flatMap((v) => [...PADROES[v]].map(Number))
}

/** Desenha num PDFDocument: (x, y) canto superior esquerdo, ocupando `largura` x `altura` pontos. */
export function desenharCode128(doc, texto, x, y, largura, altura) {
  const larguras = largurasCode128(texto)
  const total = larguras.reduce((s, w) => s + w, 0)
  const zonaQuieta = 10 // modulos em branco de cada lado, exigidos pelo padrao
  const modulo = largura / (total + zonaQuieta * 2)
  let cx = x + zonaQuieta * modulo
  doc.save().fillColor('#000')
  larguras.forEach((w, i) => {
    if (i % 2 === 0) doc.rect(cx, y, w * modulo, altura).fill()
    cx += w * modulo
  })
  doc.restore()
}
