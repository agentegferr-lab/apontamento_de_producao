import fs from 'node:fs'
import { dataBr, moeda, numero } from './pdfBase.js'
import { DISPOSICOES, GRAVIDADES, ISHIKAWA, ORIGENS } from './rnc.js'

/**
 * PDF de uma RNC no layout do formulario FQ-001 (A4 retrato, secoes 01 a 08). Campos vazios
 * saem em branco, pra poder imprimir e assinar. As fotos vao em paginas no final.
 */

const PRETO = '#1a1a1a'
const CINZA = '#6b6b6b'
const BORDA = '#8a8a8a'
const FUNDO = '#f2f2f2'
const MARGEM = 34

export function gerarPdfRnc(doc, r, { caminhoDaFoto = () => null } = {}) {
  const largura = doc.page.width - MARGEM * 2
  const limite = () => doc.page.height - MARGEM - 22
  let y = MARGEM

  function cabecalho() {
    const h = 56
    const c1 = largura * 0.27
    const c3 = largura * 0.24
    doc.lineWidth(0.7).strokeColor(BORDA).rect(MARGEM, MARGEM, largura, h).stroke()
    doc.moveTo(MARGEM + c1, MARGEM).lineTo(MARGEM + c1, MARGEM + h).moveTo(MARGEM + largura - c3, MARGEM).lineTo(MARGEM + largura - c3, MARGEM + h).stroke()
    doc.fillColor(PRETO).font('Helvetica-Bold').fontSize(20).text('GFERRO', MARGEM, MARGEM + 16, { width: c1, align: 'center' })
    doc.fontSize(7).font('Helvetica').fillColor(CINZA).text('LOJA DA FÁBRICA', MARGEM, MARGEM + 38, { width: c1, align: 'center' })
    const meio = largura - c1 - c3
    doc.fillColor(PRETO).font('Helvetica-Bold').fontSize(12.5).text('RELATÓRIO DE NÃO CONFORMIDADE', MARGEM + c1, MARGEM + 17, { width: meio, align: 'center' })
    doc.fillColor(CINZA).font('Helvetica').fontSize(8).text('Sistema de Gestão da Qualidade', MARGEM + c1, MARGEM + 35, { width: meio, align: 'center' })
    const x = MARGEM + largura - c3 + 8
    ;[['CÓDIGO', 'FQ-001'], ['REVISÃO', '00'], ['Nº', r.numero], ['STATUS', r.statusRotulo ?? '']].forEach(([k, v], i) => {
      doc.fillColor(CINZA).font('Helvetica-Bold').fontSize(6.5).text(k, x, MARGEM + 9 + i * 11.5, { width: 40, lineBreak: false })
      doc.fillColor(PRETO).fontSize(7.5).text(v, x + 40, MARGEM + 8.5 + i * 11.5, { width: c3 - 52, lineBreak: false, ellipsis: true })
    })
    y = MARGEM + h + 12
  }

  function garantir(altura) {
    if (y + altura <= limite()) return false
    doc.addPage()
    cabecalho()
    return true
  }

  function secao(num, nome, nota) {
    garantir(70) // a faixa nunca fica sozinha no pe da pagina
    doc.rect(MARGEM, y, largura, 18).fill(PRETO)
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9.5).text(`${num}   ${nome}`, MARGEM + 8, y + 5, { lineBreak: false })
    y += 18
    if (nota) {
      doc.fillColor(CINZA).font('Helvetica-Oblique').fontSize(7).text(nota, MARGEM, y + 3, { width: largura })
      y = doc.y + 3
    }
  }

  /** Quadradinho de marcar (a Helvetica do PDF nao tem o caractere de caixa). */
  function caixa(x, yy, marcada) {
    doc.lineWidth(0.8).strokeColor(PRETO).rect(x, yy, 7.5, 7.5).stroke()
    if (marcada) doc.lineWidth(1.4).moveTo(x + 1.5, yy + 4).lineTo(x + 3.3, yy + 6).lineTo(x + 6.5, yy + 1.6).stroke()
  }

  /** Celula: { rotulo, valor } ou { rotulo, opcoes: [[texto, marcada]] }; `peso` divide a linha. */
  function medir(c, w) {
    let h = c.rotulo ? 13 : 4
    if (c.opcoes) {
      let x = 0
      let linhas = 1
      doc.font('Helvetica').fontSize(8)
      for (const [t] of c.opcoes) {
        const lw = doc.widthOfString(t) + 24
        if (x + lw > w - 10 && x > 0) {
          linhas += 1
          x = 0
        }
        x += lw
      }
      h += linhas * 13
    } else {
      doc.font(c.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5)
      h += doc.heightOfString(String(c.valor || ' '), { width: w - 10 })
    }
    return Math.max(h + 5, c.alturaMinima ?? 0)
  }

  function linha(celulas, { fundo } = {}) {
    const total = celulas.reduce((s, c) => s + (c.peso ?? 1), 0)
    const larguras = celulas.map((c) => (largura * (c.peso ?? 1)) / total)
    // Texto maior que uma pagina inteira e cortado, pra nao estourar a folha.
    const h = Math.min(Math.max(...celulas.map((c, i) => medir(c, larguras[i]))), limite() - MARGEM - 100)
    garantir(h)
    let x = MARGEM
    celulas.forEach((c, i) => {
      const w = larguras[i]
      if (fundo) doc.rect(x, y, w, h).fill(FUNDO)
      doc.lineWidth(0.6).strokeColor(BORDA).rect(x, y, w, h).stroke()
      let yy = y + 4
      if (c.rotulo) {
        doc.fillColor(CINZA).font('Helvetica-Bold').fontSize(6.8).text(c.rotulo.toUpperCase(), x + 5, yy, { width: w - 10, lineBreak: false, ellipsis: true })
        yy += 11
      }
      if (c.opcoes) {
        let ox = x + 5
        for (const [t, marcada] of c.opcoes) {
          doc.font('Helvetica').fontSize(8)
          const lw = doc.widthOfString(t) + 24
          if (ox + lw > x + w - 5 && ox > x + 5) {
            ox = x + 5
            yy += 13
          }
          caixa(ox, yy, marcada)
          doc.fillColor(PRETO).font('Helvetica').fontSize(8).text(t, ox + 11, yy + 0.5, { lineBreak: false })
          ox += lw
        }
      } else if (c.valor != null && c.valor !== '') {
        doc.fillColor(PRETO).font(c.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).text(String(c.valor), x + 5, yy, { width: w - 10, height: y + h - yy - 2, ellipsis: true })
      }
      x += w
    })
    y += h
  }

  const cabecalhoColunas = (cols) => linha(cols.map(([valor, peso]) => ({ valor, peso, negrito: true })), { fundo: true })
  const simNao = (v, extra = '') => [['Não', v === false], [`Sim${extra}`, v === true]]
  const dinheiro = (n) => (n == null ? '' : moeda(n))

  cabecalho()

  // 01
  secao('01', 'IDENTIFICAÇÃO')
  linha([
    { rotulo: 'Nº RNC', valor: r.numero, negrito: true },
    { rotulo: 'Data de abertura', valor: new Date(r.abertaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) },
    { rotulo: 'Emitente', valor: r.emitente?.nome },
    { rotulo: 'Setor que detectou', valor: r.setorDeteccao },
  ])
  linha([
    { rotulo: 'Setor de origem', valor: r.setorOrigem },
    { rotulo: 'Produto / material / serviço', valor: r.produto, peso: 2 },
    { rotulo: 'Código / lote / OP / NF', valor: r.referencia },
  ])
  linha([
    { rotulo: 'Quantidade afetada', valor: r.quantidade != null ? `${numero(r.quantidade)} ${r.unidade}` : '' },
    { rotulo: 'Cliente ou fornecedor envolvido', valor: r.clienteFornecedor, peso: 3 },
  ])
  linha([{ rotulo: 'Origem', opcoes: ORIGENS.map((o) => [o.id === 'OUTRA' && r.origemOutra ? `Outra: ${r.origemOutra}` : o.rotulo, r.origem === o.id]) }])
  linha([
    { rotulo: 'Gravidade', opcoes: GRAVIDADES.map((g) => [g.rotulo, r.gravidade === g.id]) },
    { rotulo: 'Reincidência', opcoes: simNao(r.reincidencia?.sim, r.reincidencia?.rncAnterior ? ` — ${r.reincidencia.rncAnterior}` : '') },
  ])
  y += 10

  // 02
  secao('02', 'DESCRIÇÃO DA NÃO CONFORMIDADE')
  linha([{ rotulo: 'Requisito / especificação esperada (desenho, procedimento, pedido, norma)', valor: r.requisito, alturaMinima: 40 }])
  linha([{ rotulo: 'O que foi encontrado — onde e quando foi detectado', valor: r.encontrado, alturaMinima: 60 }])
  const e = r.evidencias ?? {}
  linha([{ rotulo: 'Evidências anexas', opcoes: [['Foto', e.foto], ['Relatório de inspeção', e.relatorio], ['Amostra', e.amostra], ['E-mail do cliente', e.email], [e.outraTexto ? `Outra: ${e.outraTexto}` : 'Outra', e.outra]] }])
  y += 10

  // 03
  secao('03', 'DISPOSIÇÃO IMEDIATA (CORREÇÃO)')
  cabecalhoColunas([['Disposição', 2.4], ['Quantidade', 1], ['Responsável', 1.6], ['Data', 0.9]])
  for (const { id, rotulo } of DISPOSICOES) {
    const d = r.disposicoes?.[id] ?? {}
    linha([
      { opcoes: [[d.aprovadoPor ? `${rotulo} — aprovado por: ${d.aprovadoPor}` : rotulo, d.marcado]], peso: 2.4 },
      { valor: d.quantidade, peso: 1 },
      { valor: d.responsavel, peso: 1.6 },
      { valor: d.data ? dataBr(d.data) : '', peso: 0.9 },
    ])
  }
  linha([
    { rotulo: 'Outros itens do mesmo lote / estoque verificados?', opcoes: [['Sim', r.outrosVerificados === 'SIM'], ['Não', r.outrosVerificados === 'NAO'], ['Não se aplica', r.outrosVerificados === 'NA']] },
    { rotulo: 'Custo estimado da não conformidade (R$)', valor: dinheiro(r.custo) },
  ])
  y += 10

  // 04
  const k = r.criterios ?? {}
  secao('04', 'NECESSIDADE DE AÇÃO CORRETIVA', 'Um critério marcado já exige ação corretiva (seções 5 a 7).')
  linha([{ rotulo: 'Critérios', opcoes: [['Gravidade alta', k.gravidadeAlta], ['Reincidência (2 ou mais em 90 dias)', k.reincidencia], ['Reclamação de cliente ou auditoria', k.clienteOuAuditoria], [`Custo acima de ${r.custoLimite != null ? moeda(r.custoLimite) : 'R$ ______'}`, k.custoAcima]] }])
  linha([
    { rotulo: 'Decisão', opcoes: [['Abrir ação corretiva', r.decisao?.tipo === 'ACAO'], ['Apenas correção — encerrar', r.decisao?.tipo === 'CORRECAO']], peso: 1.5 },
    { rotulo: 'Responsável pela decisão', valor: r.decisao?.responsavel },
    { rotulo: 'Assinatura', valor: '', alturaMinima: 40 },
    { rotulo: 'Data', valor: r.decisao?.data ? dataBr(r.decisao.data) : '', peso: 0.7 },
  ])
  y += 10

  // 05
  secao('05', 'ANÁLISE DE CAUSA', 'A causa raiz é de processo — nunca "falha humana" sozinha.')
  linha([{ rotulo: 'Equipe da análise', valor: r.equipe, alturaMinima: 30 }])
  cabecalhoColunas([['5 porquês', 1], ['Resposta', 4]])
  ;(r.porques ?? []).forEach((p, i) => linha([{ valor: `${i + 1}. ${i === 0 ? 'Por que ocorreu?' : 'Por quê?'}`, peso: 1, alturaMinima: 18 }, { valor: p, peso: 4 }]))
  cabecalhoColunas([['Ishikawa (6M)', 1.6], ['Sim', 0.5], ['Descrição', 4]])
  for (const { id, rotulo, dica } of ISHIKAWA) {
    const m = r.ishikawa?.[id] ?? {}
    linha([{ valor: `${rotulo}\n${dica}`, peso: 1.6 }, { opcoes: [['', m.marcado]], peso: 0.5 }, { valor: m.descricao, peso: 4 }])
  }
  linha([{ rotulo: 'Causa raiz identificada', valor: r.causaRaiz, alturaMinima: 40 }])
  y += 10

  // 06
  secao('06', 'PLANO DE AÇÃO (5W2H)')
  const colunas = [['Nº', 0.35], ['O quê', 2], ['Por quê', 1.4], ['Quem', 1], ['Onde', 0.9], ['Quando', 0.95], ['Como', 1.35], ['R$', 0.85], ['OK', 0.5]]
  cabecalhoColunas(colunas)
  const acoes = r.acoes?.length ? r.acoes : Array.from({ length: 3 }, () => ({}))
  acoes.forEach((a, i) => {
    const valores = [String(i + 1), a.oque, a.porque, a.quem, a.onde, a.quando ? dataBr(a.quando) : '', a.como, a.custo != null ? numero(a.custo) : '']
    linha([...valores.map((valor, j) => ({ valor, peso: colunas[j][1], alturaMinima: 22 })), { opcoes: [['', a.ok]], peso: colunas[8][1] }])
  })
  linha([{ rotulo: 'Documentos a atualizar', valor: r.documentosAtualizar, alturaMinima: 30 }])
  y += 10

  // 07
  const v = r.verificacao ?? {}
  secao('07', 'VERIFICAÇÃO DE EFICÁCIA', 'Entre 30 e 90 dias após concluir as ações. Se não foi eficaz, refaça a análise de causa (seção 5).')
  linha([
    { rotulo: 'Data prevista', valor: v.dataPrevista ? dataBr(v.dataPrevista) : '' },
    { rotulo: 'Data da verificação', valor: v.data ? dataBr(v.data) : '' },
    { rotulo: 'Nova ocorrência no período?', opcoes: simNao(v.novaOcorrencia, v.rncNova ? ` — ${v.rncNova}` : ''), peso: 1.4 },
    { rotulo: 'Resultado', opcoes: [['Eficaz', v.resultado === 'EFICAZ'], ['Não eficaz', v.resultado === 'NAO_EFICAZ']], peso: 1.1 },
  ])
  linha([{ rotulo: 'Como foi verificado (inspeções, lotes, período observado)', valor: v.como, alturaMinima: 40 }])
  y += 10

  // 08
  secao('08', 'ENCERRAMENTO')
  cabecalhoColunas([['Etapa', 1.6], ['Nome', 1.6], ['Assinatura', 1.4], ['Data', 0.8]])
  const s = r.assinaturas ?? {}
  for (const [etapa, quem] of [
    ['Emitente', { nome: r.emitente?.nome, data: r.abertaEm.slice(0, 10) }],
    ['Responsável pelas ações', s.responsavelAcoes],
    ['Verificação — Qualidade', s.qualidade],
    ['Aprovação do encerramento', s.aprovacao],
  ]) {
    linha([
      { valor: etapa, peso: 1.6, negrito: true, alturaMinima: 28 },
      { valor: quem?.nome, peso: 1.6 },
      { valor: '', peso: 1.4 },
      { valor: quem?.data ? dataBr(quem.data) : '', peso: 0.8 },
    ])
  }
  if (r.cancelada) linha([{ rotulo: 'RNC CANCELADA', valor: r.cancelada.motivo, negrito: true }])

  // Fotos
  const fotos = (r.fotos ?? []).map((f) => caminhoDaFoto(f)).filter((c) => c && fs.existsSync(c))
  fotos.forEach((caminho, i) => {
    if (i % 2 === 0) {
      doc.addPage()
      cabecalho()
      secao('', `EVIDÊNCIAS — ${r.numero}`)
      y += 8
    }
    const altura = (limite() - MARGEM - 100) / 2 - 10
    try {
      doc.image(caminho, MARGEM, y, { fit: [largura, altura], align: 'center', valign: 'center' })
    } catch {
      doc.fillColor(CINZA).font('Helvetica').fontSize(9).text('(foto ilegível)', MARGEM, y)
    }
    y += altura + 14
  })

  // Rodape em todas as paginas
  const paginas = doc.bufferedPageRange()
  for (let i = 0; i < paginas.count; i++) {
    doc.switchToPage(paginas.start + i)
    const fundo = doc.page.margins.bottom
    doc.page.margins.bottom = 0 // senao o pdfkit abre pagina nova pra escrever no rodape
    doc.fillColor(CINZA).font('Helvetica').fontSize(6.8)
    doc.text(`Grupo Gferro · FQ-001 Rev. 00 · ${r.numero} · Documento controlado — cópia impressa não é controlada.`, MARGEM, doc.page.height - MARGEM - 8, { width: largura - 70, lineBreak: false })
    doc.text(`Página ${i + 1} de ${paginas.count}`, MARGEM + largura - 70, doc.page.height - MARGEM - 8, { width: 70, align: 'right', lineBreak: false })
    doc.page.margins.bottom = fundo
  }
}
