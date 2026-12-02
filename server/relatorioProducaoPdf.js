/**
 * Desenha o conteudo do Relatorio de Producao num PDFDocument ja criado (ver
 * server/index.js, GET /api/relatorio-producao/pdf) — separado da geracao do documento em si
 * pra poder testar sem precisar gravar um arquivo de verdade (um PDFDocument em modo teste
 * ainda escreve bytes reais, so nao mandamos pra disco/resposta).
 *
 * Nao compartilha formatacao com o cliente (client/src/producaoCampos.js) — mesma convencao
 * do resto do projeto, client e server nunca importam um do outro.
 */

function formatarNumeroBr(n) {
  return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 })
}

function formatarMoedaNumero(n) {
  return Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatarUnidade(unidade) {
  if (!unidade) return ''
  return unidade.charAt(0) + unidade.slice(1).toLowerCase()
}

function formatarDuracao(ms) {
  const totalMin = Math.round((ms ?? 0) / 60_000)
  const h = Math.floor(totalMin / 60)
  const min = totalMin % 60
  if (h === 0) return `${min}min`
  if (min === 0) return `${h}h`
  return `${h}h${String(min).padStart(2, '0')}`
}

/** Corta o texto (com "…" no fim) pra caber em `largura` pontos, na fonte/tamanho atuais do doc. */
function truncar(doc, texto, largura) {
  const t = String(texto ?? '')
  if (doc.widthOfString(t) <= largura) return t
  let cortado = t
  while (cortado.length > 1 && doc.widthOfString(cortado + '…') > largura) {
    cortado = cortado.slice(0, -1)
  }
  return cortado + '…'
}

const COLUNAS = [
  { chave: 'dataHora', titulo: 'Data/Hora', largura: 80 },
  { chave: 'centro', titulo: 'Centro', largura: 55 },
  { chave: 'os', titulo: 'OS', largura: 62 },
  { chave: 'pedido', titulo: 'Pedido', largura: 55 },
  { chave: 'etapa', titulo: 'Etapa', largura: 75 },
  { chave: 'producao', titulo: 'Produção', largura: 62 },
  { chave: 'colaborador', titulo: 'Colaborador', largura: 82 },
  { chave: 'duracao', titulo: 'Duração', largura: 44 },
]

const COLUNAS_PAUSAS = [
  { titulo: 'Data', largura: 42 },
  { titulo: 'Início', largura: 36 },
  { titulo: 'Fim', largura: 36 },
  { titulo: 'Duração', largura: 44 },
  { titulo: 'Motivo', largura: 105 },
  { titulo: 'OS', largura: 70 },
  { titulo: 'Etapa', largura: 72 },
  { titulo: 'Colaborador', largura: 100 },
]

const dataCurta = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '—')
const horaCurta = (iso) => (iso ? iso.slice(11, 16) : '—')

function linhaDetalhado(d) {
  return {
    dataHora: d.dataHoraFinal ?? '—',
    centro: d.centro,
    os: d.nomeOrdem ?? '—',
    pedido: d.pedido ?? '—',
    etapa: d.descricaoEtapa ?? '—',
    producao: d.quantidade != null ? `${formatarNumeroBr(d.quantidade)} ${formatarUnidade(d.unidadeMedida)}` : '—',
    colaborador: d.funcionario ?? '—',
    duracao: formatarDuracao(d.duracaoMs),
  }
}

/**
 * @param doc PDFDocument ja criado (margin definido por quem chama).
 * @param porCentro / detalhado — mesmo formato devolvido por montarRelatorioProducao().
 */
export function gerarPdfRelatorioProducao(doc, { periodoRotulo, porCentro, detalhado, geradoEm, lancamentosManuais = [], pausas = null }) {
  const margemX = doc.page.margins.left
  const margemSuperior = doc.page.margins.top
  const margemInferior = doc.page.margins.bottom
  const larguraUtil = doc.page.width - margemX - doc.page.margins.right

  doc.fontSize(18).font('Helvetica-Bold').fillColor('#000').text('Relatório de Produção', margemX, margemSuperior)
  doc.fontSize(11).font('Helvetica').fillColor('#555').text(`Período: ${periodoRotulo}`, margemX, doc.y + 4)
  doc.fontSize(9).fillColor('#888').text(`Gerado em ${geradoEm}`, margemX, doc.y + 2)

  for (const l of lancamentosManuais) {
    doc.fillColor('#555').text(
      `Inclui lançamento manual (não apontado no Nomus): ${l.pedido}, ${formatarNumeroBr(l.quantidade)} ${formatarUnidade(l.unidade)} em ${l.data.split('-').reverse().join('/')} (${l.centros.join(', ')}).`,
      margemX,
      doc.y + 4,
      { width: larguraUtil },
    )
  }

  let y = doc.y + 16
  doc.fillColor('#000')

  doc.fontSize(13).font('Helvetica-Bold').text('Resumo por centro de trabalho', margemX, y)
  y = doc.y + 8

  doc.fontSize(9)
  if (porCentro.length === 0) {
    doc.font('Helvetica').fillColor('#888').text('Nenhum apontamento registrado neste período.', margemX, y)
    y = doc.y
  }
  for (const c of porCentro) {
    const producaoTexto = c.quantidades.length
      ? c.quantidades.map((q) => `${formatarNumeroBr(q.total)} ${formatarUnidade(q.unidade)}`).join(', ')
      : 'sem produção registrada'
    // Estimativa: valor do pedido rateado pela quantidade produzida (ver server/relatorioProducao.js) —
    // so aparece quando ha OS com pedido/valor resolvido no periodo.
    const valorTexto = c.valorProduzido != null ? ` · ${formatarMoedaNumero(c.valorProduzido)} (estimado)` : ''
    doc.fillColor('#000').font('Helvetica-Bold').text(c.centro, margemX, y, { continued: true })
    doc
      .font('Helvetica')
      .text(`  ${producaoTexto} · ${c.ordens} ${c.ordens === 1 ? 'ordem' : 'ordens'} · ${formatarDuracao(c.tempoMs)}${valorTexto}`)
    y = doc.y + 4
  }

  // Pausas: resumo por motivo aqui (junto do resumo por centro); a lista completa vai no fim.
  const listaPausas = pausas?.lista ?? []
  if (pausas) {
    y += 12
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#000').text('Pausas do período', margemX, y)
    y = doc.y + 8
    doc.fontSize(9)
    if (listaPausas.length === 0) {
      doc.font('Helvetica').fillColor('#888').text('Nenhuma pausa registrada neste período.', margemX, y)
      y = doc.y
    } else {
      const { total, porMotivo } = pausas.resumo
      doc.fillColor('#000').font('Helvetica-Bold').text('Tempo parado total', margemX, y, { continued: true })
      doc.font('Helvetica').text(`  ${formatarDuracao(total.tempoMs)} · ${total.pausas} ${total.pausas === 1 ? 'pausa' : 'pausas'}`)
      y = doc.y + 4
      for (const m of porMotivo) {
        const pct = total.tempoMs > 0 ? formatarNumeroBr((m.tempoMs / total.tempoMs) * 100) : '0'
        doc.fillColor('#000').font('Helvetica-Bold').text(m.motivo, margemX, y, { continued: true })
        doc
          .font('Helvetica')
          .text(`  ${formatarDuracao(m.tempoMs)} · ${m.pausas} ${m.pausas === 1 ? 'pausa' : 'pausas'} · ${pct}% do tempo parado${m.local ? ' · só no app' : ''}`)
        y = doc.y + 4
      }
    }
  }

  y += 12
  doc.fontSize(13).font('Helvetica-Bold').fillColor('#000').text('Apontamentos detalhados', margemX, y)
  y = doc.y + 10

  const alturaLinha = 16

  function desenharCabecalho() {
    let x = margemX
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#555')
    for (const col of COLUNAS) {
      doc.text(col.titulo, x, y, { width: col.largura, lineBreak: false })
      x += col.largura
    }
    y += 12
    doc.moveTo(margemX, y).lineTo(margemX + larguraUtil, y).strokeColor('#ccc').lineWidth(0.5).stroke()
    y += 4
    doc.fillColor('#000').font('Helvetica').fontSize(8)
  }

  desenharCabecalho()

  if (detalhado.length === 0) {
    doc.fontSize(9).fillColor('#888').text('Nenhum apontamento neste período.', margemX, y)
    y = doc.y
  }

  for (const d of detalhado) {
    if (y + alturaLinha > doc.page.height - margemInferior) {
      doc.addPage()
      y = margemSuperior
      desenharCabecalho()
    }
    const linha = linhaDetalhado(d)
    let x = margemX
    for (const col of COLUNAS) {
      const texto = truncar(doc, String(linha[col.chave] ?? ''), col.largura - 4)
      doc.text(texto, x, y, { width: col.largura, lineBreak: false })
      x += col.largura
    }
    y += alturaLinha
  }

  // Lista das pausas, no fim (so quando o chamador mandou o historico e ha pausas).
  if (listaPausas.length > 0) {
    if (y + 60 > doc.page.height - margemInferior) {
      doc.addPage()
      y = margemSuperior
    } else {
      y += 16
    }
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#000').text('Pausas detalhadas', margemX, y)
    y = doc.y + 10

    const cabecalhoPausas = () => {
      let cx = margemX
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#555')
      for (const col of COLUNAS_PAUSAS) {
        doc.text(col.titulo, cx, y, { width: col.largura, lineBreak: false })
        cx += col.largura
      }
      y += 12
      doc.moveTo(margemX, y).lineTo(margemX + larguraUtil, y).strokeColor('#ccc').lineWidth(0.5).stroke()
      y += 4
      doc.fillColor('#000').font('Helvetica').fontSize(8)
    }
    cabecalhoPausas()

    for (const p of listaPausas) {
      if (y + alturaLinha > doc.page.height - margemInferior) {
        doc.addPage()
        y = margemSuperior
        cabecalhoPausas()
      }
      const celulas = [dataCurta(p.data), horaCurta(p.inicio), horaCurta(p.fim), formatarDuracao(p.duracaoMs), p.motivo, p.nomeOrdem ?? '—', p.etapa ?? '—', p.funcionario?.nome ?? '—']
      let cx = margemX
      COLUNAS_PAUSAS.forEach((col, i) => {
        doc.text(truncar(doc, celulas[i], col.largura - 4), cx, y, { width: col.largura, lineBreak: false })
        cx += col.largura
      })
      y += alturaLinha
    }
  }
}
