/** Toda chamada passa pelo proxy Express — a chave do Nomus nunca chega no browser. */

export class ApiError extends Error {
  constructor(mensagem, { status, codigo, retryAfterMs, idRecurso } = {}) {
    super(mensagem)
    this.name = 'ApiError'
    this.status = status
    this.codigo = codigo
    this.retryAfterMs = retryAfterMs
    // Acompanha ATIVIDADE_INDEFINIDA: e o que a tela usa pra montar o seletor de atividade
    // em vez de deixar o operador travado.
    this.idRecurso = idRecurso
  }
}

// Ultima resposta de cada GET, guardada no navegador: a tela abre na hora com o que viu da
// ultima vez e so troca quando a resposta nova chegar (o servidor tambem responde do cache).
const PREFIXO_CACHE = 'gfero:cache:'
function lerCacheLocal(caminho) {
  try {
    const bruto = localStorage.getItem(PREFIXO_CACHE + caminho)
    return bruto ? JSON.parse(bruto) : null
  } catch {
    return null
  }
}
function gravarCacheLocal(caminho, corpo) {
  try {
    localStorage.setItem(PREFIXO_CACHE + caminho, JSON.stringify(corpo))
  } catch {
    // cota cheia ou navegador sem storage: so perde a abertura instantanea
  }
}

async function chamar(caminho, opcoes = {}) {
  let resposta
  try {
    resposta = await fetch(caminho, {
      ...opcoes,
      headers: { 'Content-Type': 'application/json', ...opcoes.headers },
    })
  } catch {
    throw new ApiError('Sem conexao com o servidor do terminal.', { status: 0 })
  }

  const texto = await resposta.text()
  let corpo = null
  try {
    corpo = texto ? JSON.parse(texto) : null
  } catch {
    corpo = texto
  }

  if (!resposta.ok) {
    throw new ApiError(corpo?.mensagem || `Erro ${resposta.status}`, {
      status: resposta.status,
      codigo: corpo?.codigo,
      retryAfterMs: corpo?.retryAfterMs,
      idRecurso: corpo?.idRecurso,
    })
  }
  if (!opcoes.method || opcoes.method === 'GET') gravarCacheLocal(caminho, corpo)
  return corpo
}

// Acesso ao almoxarifado: nome do responsavel e senha, guardados so nesta aba do navegador
// (sessionStorage). O servidor confere a senha em toda chamada /api/almox.
const CHAVE_ALMOX = 'almox-acesso'
export function acessoAlmox() {
  try {
    const a = JSON.parse(sessionStorage.getItem(CHAVE_ALMOX))
    return a?.senha && a?.nome ? a : null
  } catch {
    return null
  }
}
function cabecalhosAlmox() {
  const a = acessoAlmox()
  return a ? { 'X-Almox-Senha': encodeURIComponent(a.senha), 'X-Almox-Responsavel': encodeURIComponent(a.nome) } : {}
}
const almox = (caminho, opcoes = {}) => chamar(caminho, { ...opcoes, headers: { ...opcoes.headers, ...cabecalhosAlmox() } })

export const api = {
  cacheLocal: lerCacheLocal,
  terminal: () => chamar('/api/terminal'),
  atividades: (idRecurso) => chamar(`/api/atividades?idRecurso=${encodeURIComponent(idRecurso)}`),
  kanban: () => chamar('/api/kanban'),
  kanbanForcarAtualizacao: () => chamar('/api/kanban/atualizar', { method: 'POST' }),
  paradas: (inicio, fim) =>
    chamar(`/api/paradas?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`),
  relatorioProducao: (inicio, fim) =>
    chamar(`/api/relatorio-producao?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`),
  andamento: () => chamar('/api/andamento'),
  iniciar: (dados) => chamar('/api/iniciar', { method: 'POST', body: JSON.stringify(dados) }),
  pausar: (dados) => chamar('/api/pausar', { method: 'POST', body: JSON.stringify(dados) }),
  finalizar: (dados) => chamar('/api/finalizar', { method: 'POST', body: JSON.stringify(dados) }),
  motivosParada: (idOperacaoOrdem) =>
    chamar(`/api/motivos-parada?idOperacaoOrdem=${encodeURIComponent(idOperacaoOrdem)}`),
  resolverOperacao: (codigoOrdem, codigoProcesso) =>
    chamar('/api/resolver-operacao', {
      method: 'POST',
      body: JSON.stringify({ codigoOrdem, codigoProcesso }),
    }),
  // Cancelar apontamento feito errado (ver ModalCancelarApontamento.jsx)
  cancelamento: {
    consultar: (codigoOrdem, codigoProcesso) =>
      chamar('/api/cancelar/consultar', { method: 'POST', body: JSON.stringify({ codigoOrdem, codigoProcesso }) }),
    descartarEmAndamento: (dados) => chamar('/api/cancelar/em-andamento', { method: 'POST', body: JSON.stringify(dados) }),
    cancelarGravados: (dados) => chamar('/api/cancelar/gravados', { method: 'POST', body: JSON.stringify(dados) }),
  },
  // Almoxarifado (ver TelaAlmoxarifado.jsx e TelaAlmoxarife.jsx)
  almox: {
    entrar: async (nome, senha) => {
      await chamar('/api/almox/login', { method: 'POST', body: JSON.stringify({ nome, senha }) })
      sessionStorage.setItem(CHAVE_ALMOX, JSON.stringify({ nome: nome.trim(), senha }))
    },
    sair: () => sessionStorage.removeItem(CHAVE_ALMOX),
    itens: () => almox('/api/almox/itens'),
    criarItem: (dados) => almox('/api/almox/itens', { method: 'POST', body: JSON.stringify(dados) }),
    salvarItem: (id, dados) => almox(`/api/almox/itens/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(dados) }),
    movimentar: (dados) => almox('/api/almox/movimentos', { method: 'POST', body: JSON.stringify(dados) }),
    desfazer: (id, dados = {}) => almox(`/api/almox/movimentos/${encodeURIComponent(id)}/desfazer`, { method: 'POST', body: JSON.stringify(dados) }),
    movimentos: (itemId) => almox(`/api/almox/movimentos${itemId ? `?itemId=${encodeURIComponent(itemId)}` : ''}`),
    contagem: (contagens) => almox('/api/almox/contagem', { method: 'POST', body: JSON.stringify({ contagens }) }),
    alertas: () => almox('/api/almox/alertas'),
    previsao: (dias = 14, atualizar = false) => almox(`/api/almox/previsao?dias=${dias}${atualizar ? '&atualizar=1' : ''}`),
    // PDF com a senha no cabecalho (nunca na URL): baixa e devolve um link local (blob).
    etiquetasPdf: async (ids) => {
      const r = await fetch(`/api/almox/etiquetas.pdf?ids=${ids.map(encodeURIComponent).join(',')}`, { headers: cabecalhosAlmox() })
      if (!r.ok) throw new ApiError((await r.json().catch(() => null))?.mensagem ?? `Erro ${r.status}`, { status: r.status })
      return URL.createObjectURL(await r.blob())
    },
  },
  // Nao conformidade (ver TelaRnc.jsx)
  rnc: {
    opcoes: () => chamar('/api/rnc/opcoes'),
    pedido: (numero) => chamar(`/api/rnc/pedido/${encodeURIComponent(numero)}`),
    listar: () => chamar('/api/rnc'),
    obter: (id) => chamar(`/api/rnc/${encodeURIComponent(id)}`),
    abrir: (dados) => chamar('/api/rnc', { method: 'POST', body: JSON.stringify(dados) }),
    salvar: (id, dados) => chamar(`/api/rnc/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(dados) }),
    encerrar: (id, nome) => chamar(`/api/rnc/${encodeURIComponent(id)}/encerrar`, { method: 'POST', body: JSON.stringify({ nome }) }),
    cancelar: (id, motivo) => chamar(`/api/rnc/${encodeURIComponent(id)}/cancelar`, { method: 'POST', body: JSON.stringify({ motivo }) }),
    enviarFoto: (id, blob) =>
      chamar(`/api/rnc/${encodeURIComponent(id)}/fotos`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type } }),
    urlFoto: (id, arquivo) => `/api/rnc/${encodeURIComponent(id)}/fotos/${encodeURIComponent(arquivo)}`,
    urlPdf: (id) => `/api/rnc/${encodeURIComponent(id)}/pdf`,
  },
  // Placas de EPS (ver TelaEps.jsx)
  eps: {
    tipos: () => chamar('/api/eps/tipos'),
    listar: (inicio, fim) => chamar(`/api/eps?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`),
    lancar: (dados) => chamar('/api/eps', { method: 'POST', body: JSON.stringify(dados) }),
    cancelar: (id, matricula = '') =>
      chamar(`/api/eps/${encodeURIComponent(id)}?matricula=${encodeURIComponent(matricula)}`, { method: 'DELETE' }),
  },
  planejamento: () => chamar('/api/planejamento'),
  agendar: (dados) => chamar('/api/planejamento', { method: 'POST', body: JSON.stringify(dados) }),
  moverPlanejado: (id, data) =>
    chamar(`/api/planejamento/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ data }) }),
  removerPlanejado: (id) => chamar(`/api/planejamento/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sugerirPlanejamento: (dados) =>
    chamar('/api/planejamento/sugestao', { method: 'POST', body: JSON.stringify(dados) }),
  pedidosOcultos: {
    ocultar: (pedido) => chamar('/api/pedidos-ocultos', { method: 'POST', body: JSON.stringify({ pedido }) }),
    listar: () => chamar('/api/pedidos-ocultos'),
    mostrar: (codigo) => chamar(`/api/pedidos-ocultos/${encodeURIComponent(codigo)}`, { method: 'DELETE' }),
  },
  materiais: (idProduto, quantidade) =>
    chamar('/api/materiais', { method: 'POST', body: JSON.stringify({ idProduto, quantidade }) }),
  // { cliente, valor, metragem } ja resolvidos do Nomus pra esse pedido, ou lanca 404 se
  // ainda nao apareceu numa ordem (ver server/pedidos.js, buscarPedidoPorCodigo).
  buscarPedido: (codigo) => chamar(`/api/pedidos/buscar?codigo=${encodeURIComponent(codigo)}`),
  caminhoes: {
    listar: () => chamar('/api/caminhoes'),
    criar: (dados) => chamar('/api/caminhoes', { method: 'POST', body: JSON.stringify(dados) }),
    atualizar: (id, dados) =>
      chamar(`/api/caminhoes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(dados) }),
  },
  motoristas: {
    listar: () => chamar('/api/motoristas'),
    criar: (dados) => chamar('/api/motoristas', { method: 'POST', body: JSON.stringify(dados) }),
    atualizar: (id, dados) =>
      chamar(`/api/motoristas/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(dados) }),
  },
  entregas: {
    listar: () => chamar('/api/entregas'),
    lancar: (dados) => chamar('/api/entregas', { method: 'POST', body: JSON.stringify(dados) }),
    remover: (id) => chamar(`/api/entregas/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    // Relatorio completo em PDF: iniciar() devolve { id }; estado(id) { status, feitos, total };
    // urlPdf(id) e o link de download quando status === 'pronto'.
    relatorioCompleto: {
      // tipo: 'completo' (por loja + recebimento) ou 'prazo' (data prometida x data real)
      iniciar: (inicio, fim, rotulo, tipo = 'completo') =>
        chamar('/api/entregas/relatorio-completo', { method: 'POST', body: JSON.stringify({ inicio, fim, rotulo, tipo }) }),
      estado: (id) => chamar(`/api/entregas/relatorio-completo/${encodeURIComponent(id)}`),
      urlPdf: (id) => `/api/entregas/relatorio-completo/${encodeURIComponent(id)}/pdf`,
    },
  },
}
