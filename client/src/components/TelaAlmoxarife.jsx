import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { comUnidade, dataHora, diaBr, filtrarItens, formatarQtd, ROTULO_SITUACAO, tintaEmKg } from '../almoxCampos.js'

const ABAS = [
  ['alertas', 'Alertas e compras'],
  ['entrada', 'Entrada / perda'],
  ['contagem', 'Contagem'],
  ['itens', 'Itens e estoque'],
  ['movimentos', 'Movimentos'],
  ['etiquetas', 'Etiquetas'],
]

function Pill({ item }) {
  return <span className={`almox__pill almox__pill--${item.situacao.toLowerCase()}`}>{ROTULO_SITUACAO[item.situacao]}</span>
}

/** Campo de busca que mostra os itens encontrados e devolve o escolhido. */
function SeletorItem({ itens, valor, onEscolher, rotulo = 'Item' }) {
  const [busca, setBusca] = useState('')
  const lista = busca ? filtrarItens(itens, { busca }).slice(0, 8) : []
  if (valor) {
    return (
      <div className="almox__escolhido almox__escolhido--linha">
        <span>
          <strong>{valor.nome}</strong> · {valor.codigo} · saldo {comUnidade(valor.saldo, valor.unidade)}
        </span>
        <button type="button" className="botao botao--neutro eps__cancelar" onClick={() => onEscolher(null)}>
          Trocar
        </button>
      </div>
    )
  }
  return (
    <div className="rnc__campo rnc__campo--largo">
      <span>{rotulo}</span>
      <input className="modal__campo" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Bipe a etiqueta ou digite parte do nome" aria-label={rotulo} />
      {lista.length > 0 && (
        <ul className="almox__sugestoes">
          {lista.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => (onEscolher(i), setBusca(''))}>
                {i.nome} <small>{i.codigo}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function AbaAlertas({ onIrParaEntrada }) {
  const [alertas, setAlertas] = useState(null)
  const [previsao, setPrevisao] = useState(null)
  const [carregandoPrevisao, setCarregandoPrevisao] = useState(false)
  const [erro, setErro] = useState(null)

  useEffect(() => {
    api.almox.alertas().then(setAlertas).catch((e) => setErro(e.message))
  }, [])

  async function verPrevisao(atualizar = false) {
    setCarregandoPrevisao(true)
    try {
      setPrevisao(await api.almox.previsao(14, atualizar))
    } catch (e) {
      setErro(e.message)
    } finally {
      setCarregandoPrevisao(false)
    }
  }

  if (erro) return <p className="aviso aviso--erro">{erro}</p>
  if (!alertas) return <p className="vazio">Carregando...</p>

  return (
    <div className="almox__aba">
      <div className="entregas__indicadores">
        <div className="indicador almox__kpi--critico">
          <span className="indicador__titulo">Zerados</span>
          <span className="indicador__valor">{alertas.totais.zerados}</span>
        </div>
        <div className="indicador almox__kpi--atencao">
          <span className="indicador__titulo">Abaixo do mínimo</span>
          <span className="indicador__valor">{alertas.totais.baixos}</span>
        </div>
        <div className="indicador">
          <span className="indicador__titulo">Retiradas sem saldo (7 dias)</span>
          <span className="indicador__valor">{alertas.retiradasSemSaldo.length}</span>
          <span className="indicador__aux">material que pode ter chegado sem entrada</span>
        </div>
        <div className="indicador">
          <span className="indicador__titulo">Parados há 90 dias</span>
          <span className="indicador__valor">{alertas.parados.length}</span>
        </div>
      </div>

      <h2 className="lista-titulo">Lista de compras</h2>
      {alertas.repor.length === 0 ? (
        <p className="vazio">Nada para repor agora.</p>
      ) : (
        <div className="tabela-wrap">
          <table className="relatorio-producao__tabela">
            <thead>
              <tr>
                <th>Item</th>
                <th>Situação</th>
                <th className="col-numerica">Saldo</th>
                <th className="col-numerica">Mínimo</th>
                <th className="col-numerica">Consumo/dia</th>
                <th className="col-numerica">Dura</th>
                <th className="col-numerica">Comprar</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {alertas.repor.map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.nome}
                    <small className="rnc__sub">
                      {i.codigo}
                      {i.prateleira ? ` · Prat. ${i.prateleira}` : ''}
                    </small>
                  </td>
                  <td>
                    <Pill item={i} />
                  </td>
                  <td className="col-numerica">{comUnidade(i.saldo, i.unidade)}</td>
                  <td className="col-numerica" title={i.minimoOrigem === 'AUTOMATICO' ? 'Calculado pelo consumo das últimas 4 semanas' : 'Mínimo fixo do cadastro'}>
                    {i.pontoPedido != null ? formatarQtd(i.pontoPedido) : '—'}
                    {i.minimoOrigem === 'AUTOMATICO' && <small className="rnc__sub">automático</small>}
                  </td>
                  <td className="col-numerica">{i.consumoDiario ? formatarQtd(i.consumoDiario) : '—'}</td>
                  <td className="col-numerica">{i.diasRestantes != null ? `${i.diasRestantes} dia(s)` : '—'}</td>
                  <td className="col-numerica">
                    <strong>{comUnidade(i.comprar, i.unidade)}</strong>
                  </td>
                  <td>
                    <button type="button" className="botao botao--neutro eps__cancelar" onClick={() => onIrParaEntrada(i)}>
                      Dar entrada
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {alertas.retiradasSemSaldo.length > 0 && (
        <>
          <h2 className="lista-titulo">Retiradas sem saldo no sistema</h2>
          <p className="rnc__nota">O operador retirou mais do que o sistema tinha. Confira se faltou dar entrada.</p>
          <ul className="almox__lista-simples">
            {alertas.retiradasSemSaldo.map((m) => (
              <li key={m.id}>
                {dataHora(m.em)} · {m.item?.nome} · {comUnidade(m.quantidade, m.item?.unidade)} por {m.colaborador?.nome ?? '—'} · ficou {formatarQtd(m.saldoApos)}
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className="lista-titulo">Previsão pela programação (próximos 14 dias)</h2>
      <p className="rnc__nota">Material das OS agendadas no Planejamento (lista de materiais do Nomus) contra o saldo de hoje.</p>
      {!previsao ? (
        <button type="button" className="botao botao--neutro eps__botao-topo" onClick={() => verPrevisao()} disabled={carregandoPrevisao}>
          {carregandoPrevisao ? 'Calculando (consulta o Nomus)...' : 'Calcular previsão'}
        </button>
      ) : (
        <>
          <p className="rnc__nota">
            {previsao.agendados} OS agendadas · calculado em {dataHora(previsao.calculadoEm)}{' '}
            <button type="button" className="almox__link" onClick={() => verPrevisao(true)} disabled={carregandoPrevisao}>
              recalcular
            </button>
          </p>
          {previsao.itens.length === 0 ? (
            <p className="vazio">Nenhum item do almoxarifado aparece nas OS agendadas.</p>
          ) : (
            <div className="tabela-wrap">
              <table className="relatorio-producao__tabela">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="col-numerica">Saldo</th>
                    <th className="col-numerica">Precisa</th>
                    <th className="col-numerica">Falta</th>
                    <th>Acaba em</th>
                    <th>OS</th>
                  </tr>
                </thead>
                <tbody>
                  {previsao.itens.map((p) => (
                    <tr key={p.itemId}>
                      <td>{p.nome}</td>
                      <td className="col-numerica">{comUnidade(p.saldo, p.unidade)}</td>
                      <td className="col-numerica">{comUnidade(p.necessario, p.unidade)}</td>
                      <td className={`col-numerica ${p.faltam > 0 ? 'eps__neg' : ''}`}>{p.faltam > 0 ? comUnidade(p.faltam, p.unidade) : '—'}</td>
                      <td className={p.dataFalta ? 'eps__neg' : ''}>{p.dataFalta ? diaBr(p.dataFalta) : 'Dá conta'}</td>
                      <td>
                        <small>{p.ordens.map((o) => `${o.nomeOrdem} (${diaBr(o.data).slice(0, 5)})`).join(', ')}</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {previsao.semConversao.length > 0 && (
            <p className="rnc__alerta">
              Fora da previsão por falta de conversão no cadastro (aba Itens): {previsao.semConversao.map((s) => `${s.nome} (quantos ${s.unidadeNomus} por ${s.unidade})`).join('; ')}.
            </p>
          )}
        </>
      )}
    </div>
  )
}

function AbaEntrada({ itens, inicial, onMudou }) {
  const [tipo, setTipo] = useState('ENTRADA')
  const [item, setItem] = useState(inicial ?? null)
  const [f, setF] = useState({ quantidade: '', fornecedor: '', nf: '', motivo: '' })
  const [aviso, setAviso] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const mudar = (k) => (e) => setF((a) => ({ ...a, [k]: e.target.value }))

  async function salvar(e) {
    e.preventDefault()
    if (!item) return setAviso({ tipo: 'erro', texto: 'Escolha o item.' })
    setOcupado(true)
    setAviso(null)
    try {
      const r = await api.almox.movimentar({ tipo, itemId: item.id, ...f })
      setAviso({ tipo: 'ok', texto: `${tipo === 'ENTRADA' ? 'Entrada' : 'Perda'} registrada: ${comUnidade(r.movimento.quantidade, r.item.unidade)} de ${r.item.nome}. Saldo agora: ${comUnidade(r.item.saldo, r.item.unidade)}.` })
      setItem(null)
      setF((a) => ({ ...a, quantidade: '', nf: '', motivo: '' }))
      onMudou()
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message })
    } finally {
      setOcupado(false)
    }
  }

  return (
    <form className="almox__aba entregas__painel eps__form" onSubmit={salvar}>
      <div className="rnc__opcoes" role="radiogroup" aria-label="Tipo">
        {[
          ['ENTRADA', 'Entrada (chegou material)'],
          ['PERDA', 'Perda ou descarte'],
        ].map(([v, t]) => (
          <button key={v} type="button" role="radio" aria-checked={tipo === v} className={`rnc__opcao ${tipo === v ? 'rnc__opcao--ativa' : ''}`} onClick={() => setTipo(v)}>
            {t}
          </button>
        ))}
      </div>
      <div className="rnc__grade">
        <SeletorItem itens={itens} valor={item} onEscolher={setItem} />
        <label className="rnc__campo">
          <span>Quantidade{item ? ` (${item.unidade}${tintaEmKg(item) ? ', 1 caixa = 25 kg' : ''})` : ''}</span>
          <input className="modal__campo" value={f.quantidade} onChange={mudar('quantidade')} inputMode="decimal" required />
        </label>
        {tipo === 'ENTRADA' ? (
          <>
            <label className="rnc__campo">
              <span>Fornecedor (opcional)</span>
              <input className="modal__campo" value={f.fornecedor} onChange={mudar('fornecedor')} />
            </label>
            <label className="rnc__campo">
              <span>Nota fiscal (opcional)</span>
              <input className="modal__campo" value={f.nf} onChange={mudar('nf')} />
            </label>
          </>
        ) : (
          <label className="rnc__campo rnc__campo--largo">
            <span>Motivo</span>
            <input className="modal__campo" value={f.motivo} onChange={mudar('motivo')} placeholder="Ex.: vencido, molhado, amassado" required />
          </label>
        )}
      </div>
      {aviso && <p className={`aviso aviso--${aviso.tipo}`}>{aviso.texto}</p>}
      <button type="submit" className={`botao ${tipo === 'ENTRADA' ? 'botao--iniciar' : 'botao--finalizar'}`} disabled={ocupado}>
        {ocupado ? 'Salvando...' : tipo === 'ENTRADA' ? 'DAR ENTRADA' : 'REGISTRAR PERDA'}
      </button>
    </form>
  )
}

function AbaContagem({ itens, categorias, onMudou }) {
  const [categoria, setCategoria] = useState(categorias[0] ?? '')
  const [contado, setContado] = useState({})
  const [resultado, setResultado] = useState(null)
  const [aviso, setAviso] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const daCategoria = itens.filter((i) => !categoria || i.categoria === categoria).sort((a, b) => (a.prateleira || '~').localeCompare(b.prateleira || '~') || a.nome.localeCompare(b.nome))
  const preenchidos = Object.entries(contado).filter(([, v]) => String(v).trim() !== '')

  async function fechar() {
    if (preenchidos.length === 0) return setAviso({ tipo: 'erro', texto: 'Digite a contagem de pelo menos um item.' })
    setOcupado(true)
    setAviso(null)
    try {
      const ajustes = await api.almox.contagem(preenchidos.map(([itemId, v]) => ({ itemId, contado: v })))
      setResultado({ contados: preenchidos.length, ajustes })
      setContado({})
      onMudou()
    } catch (e) {
      setAviso({ tipo: 'erro', texto: e.message })
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="almox__aba">
      <p className="rnc__nota">Conte e digite o que tem na prateleira. O saldo do sistema não aparece aqui, para a contagem não ser influenciada. Serve também para o saldo inicial.</p>
      <div className="rnc__opcoes">
        {categorias.map((c) => (
          <button key={c} type="button" className={`rnc__opcao ${categoria === c ? 'rnc__opcao--ativa' : ''}`} onClick={() => setCategoria(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="tabela-wrap">
        <table className="relatorio-producao__tabela">
          <thead>
            <tr>
              <th>Prateleira</th>
              <th>Item</th>
              <th>Unidade</th>
              <th className="col-numerica">Contei</th>
            </tr>
          </thead>
          <tbody>
            {daCategoria.map((i) => (
              <tr key={i.id}>
                <td>{i.prateleira || '—'}</td>
                <td>
                  {i.nome}
                  <small className="rnc__sub">{i.codigo}</small>
                </td>
                <td>{i.unidade}</td>
                <td className="col-numerica">
                  <input
                    className="modal__campo almox__contei"
                    value={contado[i.id] ?? ''}
                    onChange={(e) => setContado((c) => ({ ...c, [i.id]: e.target.value.replace(/\./g, ',').replace(/[^\d,]/g, '') }))}
                    inputMode="decimal"
                    aria-label={`Contagem de ${i.nome}`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="rnc__barra">
        {aviso && <p className={`aviso aviso--${aviso.tipo}`}>{aviso.texto}</p>}
        <button type="button" className="botao botao--iniciar eps__botao-topo" onClick={fechar} disabled={ocupado}>
          Fechar contagem ({preenchidos.length})
        </button>
      </div>
      {resultado && (
        <div className="rnc__alerta">
          <strong>
            {resultado.contados} item(ns) contado(s), {resultado.ajustes.length} com diferença.
          </strong>
          {resultado.ajustes.length > 0 && (
            <ul>
              {resultado.ajustes.map((a) => (
                <li key={a.itemId}>
                  {a.nome}: sistema {formatarQtd(a.antes)}, contado {formatarQtd(a.contado)} ({a.diferenca > 0 ? '+' : ''}
                  {formatarQtd(a.diferenca)} {a.unidade})
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

const VAZIO = { nome: '', categoria: '', unidade: 'un', prateleira: '', minimo: '', codigoNomus: '', conversaoNomus: '', estoque: '' }

const textoEstoque = (saldo) => String(saldo).replace('.', ',')

/** Formulario em branco de produto novo (categoria "Outros" ate escolher outra). */
const formNovo = (categorias, nome = '') => ({ ...VAZIO, nome, categoria: categorias.includes('Outros') ? 'Outros' : (categorias[0] ?? '') })

function AbaItens({ itens, categorias, onMudou, cadastrar }) {
  const [busca, setBusca] = useState('')
  const [editando, setEditando] = useState(cadastrar ? 'novo' : null) // item ou 'novo'
  const [f, setF] = useState(() => (cadastrar ? formNovo(categorias, cadastrar.nome) : VAZIO))
  const [aviso, setAviso] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const visiveis = filtrarItens(itens, { busca })

  function editar(i) {
    setEditando(i)
    setAviso(null)
    setF(i === 'novo' ? formNovo(categorias) : { nome: i.nome, categoria: i.categoria, unidade: i.unidade, prateleira: i.prateleira ?? '', minimo: i.minimo ?? '', codigoNomus: i.codigoNomus ?? '', conversaoNomus: i.conversaoNomus ?? '', estoque: textoEstoque(i.saldo) })
  }
  const mudar = (k) => (e) => setF((a) => ({ ...a, [k]: e.target.value }))

  async function salvar(e) {
    e.preventDefault()
    setOcupado(true)
    setAviso(null)
    const { estoque, ...cadastro } = f
    const novo = editando === 'novo'
    // Estoque so e gravado se foi mexido: vira um movimento de ajuste, que fica no historico.
    const mudouEstoque = estoque.trim() !== '' && estoque !== (novo ? '' : textoEstoque(editando.saldo))
    let salvo = null
    try {
      salvo = novo ? await api.almox.criarItem(cadastro) : await api.almox.salvarItem(editando.id, cadastro)
      if (mudouEstoque) await api.almox.contagem([{ itemId: salvo.id, contado: estoque, motivo: 'Ajuste manual' }])
      setAviso({ tipo: 'ok', texto: `${salvo.nome} salvo (${salvo.codigo}).${mudouEstoque ? ` Estoque agora: ${estoque} ${salvo.unidade}.` : ''}` })
      setEditando(null)
      onMudou()
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message })
      // Cadastro gravou e o ajuste falhou: segue editando o mesmo item (nao cria outro).
      if (salvo) {
        setEditando(salvo)
        onMudou()
      }
    } finally {
      setOcupado(false)
    }
  }

  async function desativar() {
    setOcupado(true)
    try {
      await api.almox.salvarItem(editando.id, { ativo: false })
      setAviso({ tipo: 'ok', texto: `${editando.nome} desativado. O histórico continua guardado.` })
      setEditando(null)
      onMudou()
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message })
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="almox__aba">
      {aviso && <p className={`aviso aviso--${aviso.tipo}`}>{aviso.texto}</p>}
      {editando ? (
        <form className="entregas__painel eps__form" onSubmit={salvar}>
          <h2 className="entregas__painel-titulo">{editando === 'novo' ? 'Cadastrar produto novo' : `${editando.codigo} · ${editando.nome}`}</h2>
          <div className="rnc__grade">
            <label className="rnc__campo rnc__campo--largo">
              <span>Nome</span>
              <input className="modal__campo" value={f.nome} onChange={mudar('nome')} required />
            </label>
            <label className="rnc__campo rnc__campo--largo">
              <span>Estoque atual ({f.unidade || 'unidade'})</span>
              <input className="modal__campo" value={f.estoque} onChange={(e) => setF((a) => ({ ...a, estoque: e.target.value.replace(/\./g, ',').replace(/[^\d,]/g, '') }))} inputMode="decimal" />
            </label>
            <label className="rnc__campo">
              <span>Categoria</span>
              <select className="seletor" value={f.categoria} onChange={mudar('categoria')}>
                {categorias.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="rnc__campo">
              <span>Unidade de controle</span>
              <input className="modal__campo" value={f.unidade} onChange={mudar('unidade')} placeholder="un, caixa, bobina..." required />
            </label>
            <label className="rnc__campo">
              <span>Prateleira</span>
              <input className="modal__campo" value={f.prateleira} onChange={mudar('prateleira')} placeholder="Ex.: B3" />
            </label>
            <label className="rnc__campo">
              <span>Mínimo (vazio = automático)</span>
              <input className="modal__campo" value={f.minimo} onChange={mudar('minimo')} inputMode="decimal" />
            </label>
            <label className="rnc__campo">
              <span>Código no Nomus</span>
              <input className="modal__campo" value={f.codigoNomus} onChange={mudar('codigoNomus')} placeholder="Para a previsão pela programação" />
            </label>
            <label className="rnc__campo">
              <span>Conversão do Nomus</span>
              <input className="modal__campo" value={f.conversaoNomus} onChange={mudar('conversaoNomus')} inputMode="decimal" placeholder="Ex.: m² por bobina" />
            </label>
          </div>
          <p className="rnc__nota">Conversão: quantas unidades do Nomus (m², kg) cabem em 1 {f.unidade || 'unidade'} daqui. Ex.: uma bobina que rende 1.200 m² leva 1200.</p>
          <div className="rnc__encerrar">
            <button type="submit" className="botao botao--iniciar eps__botao-topo" disabled={ocupado}>
              Salvar
            </button>
            <button type="button" className="botao botao--neutro eps__botao-topo" onClick={() => setEditando(null)}>
              Cancelar
            </button>
            {editando !== 'novo' && (
              <button type="button" className="botao botao--cancelar eps__botao-topo" onClick={desativar} disabled={ocupado}>
                Desativar item
              </button>
            )}
          </div>
        </form>
      ) : (
        <>
          <div className="eps__periodos">
            <input className="modal__campo rnc__busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar item" aria-label="Buscar item" />
            <button type="button" className="botao botao--iniciar eps__botao-topo" onClick={() => editar('novo')}>
              + Cadastrar produto
            </button>
          </div>
          <div className="tabela-wrap">
            <table className="relatorio-producao__tabela">
              <thead>
                <tr>
                  <th />
                  <th>Código</th>
                  <th>Item</th>
                  <th>Categoria</th>
                  <th>Prat.</th>
                  <th className="col-numerica">Saldo</th>
                  <th className="col-numerica">Mínimo</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((i) => (
                  <tr key={i.id} className="rnc__linha" onClick={() => editar(i)}>
                    <td>
                      <button type="button" className="botao botao--neutro eps__cancelar" onClick={() => editar(i)} aria-label={`Editar ${i.nome}`}>
                        Editar
                      </button>
                    </td>
                    <td>
                      <button type="button" className="rnc__numero" onClick={() => editar(i)}>
                        {i.codigo}
                      </button>
                    </td>
                    <td>{i.nome}</td>
                    <td>{i.categoria}</td>
                    <td>{i.prateleira || '—'}</td>
                    <td className="col-numerica">{comUnidade(i.saldo, i.unidade)}</td>
                    <td className="col-numerica">{i.minimo != null ? formatarQtd(i.minimo) : i.pontoPedido != null ? `${formatarQtd(i.pontoPedido)} (auto)` : '—'}</td>
                    <td>
                      <Pill item={i} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function AbaMovimentos({ itens, onMudou }) {
  const [lista, setLista] = useState(null)
  const [item, setItem] = useState(null)
  const [erro, setErro] = useState(null)

  const carregar = useCallback(() => {
    api.almox.movimentos(item?.id).then(setLista).catch((e) => setErro(e.message))
  }, [item])

  useEffect(() => {
    carregar()
  }, [carregar])

  async function desfazer(m) {
    try {
      await api.almox.desfazer(m.id, { admin: true })
      carregar()
      onMudou()
    } catch (e) {
      setErro(e.message)
    }
  }

  return (
    <div className="almox__aba">
      <SeletorItem itens={itens} valor={item} onEscolher={setItem} rotulo="Filtrar por item (opcional)" />
      {erro && <p className="aviso aviso--erro">{erro}</p>}
      {!lista ? (
        <p className="vazio">Carregando...</p>
      ) : lista.length === 0 ? (
        <p className="vazio">Nenhum movimento ainda.</p>
      ) : (
        <div className="tabela-wrap">
          <table className="relatorio-producao__tabela">
            <thead>
              <tr>
                <th>Quando</th>
                <th>Tipo</th>
                <th>Item</th>
                <th className="col-numerica">Qtd.</th>
                <th className="col-numerica">Saldo depois</th>
                <th>Quem</th>
                <th>Detalhe</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lista.map((m) => (
                <tr key={m.id} className={m.estornadoPor ? 'almox__estornado' : ''}>
                  <td>{dataHora(m.em)}</td>
                  <td>
                    {m.rotulo}
                    {m.semSaldo && <small className="rnc__sub eps__neg">sem saldo</small>}
                  </td>
                  <td>{m.item?.nome}</td>
                  <td className={`col-numerica ${m.delta < 0 ? 'eps__neg' : ''}`}>
                    {m.delta > 0 ? '+' : ''}
                    {formatarQtd(m.delta)}
                  </td>
                  <td className="col-numerica">{formatarQtd(m.saldoApos)}</td>
                  <td>
                    {m.colaborador?.nome ?? '—'}
                    {m.registradoPor && m.registradoPor !== m.colaborador?.nome && <small className="rnc__sub">lançado por {m.registradoPor}</small>}
                  </td>
                  <td>
                    <small>{[m.ordem?.nomeOrdem, m.fornecedor, m.nf && `NF ${m.nf}`, m.motivo, m.observacao, m.estornadoPor && 'desfeito'].filter(Boolean).join(' · ')}</small>
                  </td>
                  <td>
                    {!m.estornadoPor && m.tipo !== 'ESTORNO' && (
                      <button type="button" className="botao botao--neutro eps__cancelar" onClick={() => desfazer(m)}>
                        Desfazer
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function AbaEtiquetas({ itens, categorias }) {
  const [categoria, setCategoria] = useState('')
  const [marcados, setMarcados] = useState(() => new Set())
  const [erro, setErro] = useState(null)
  const [gerando, setGerando] = useState(false)

  // A janela abre ja no clique (senao o navegador bloqueia) e recebe o PDF quando ficar pronto.
  async function gerar() {
    const janela = window.open('', '_blank')
    setGerando(true)
    setErro(null)
    try {
      const url = await api.almox.etiquetasPdf([...marcados])
      if (janela) janela.location.href = url
      else window.location.href = url
    } catch (e) {
      janela?.close()
      setErro(e.message)
    } finally {
      setGerando(false)
    }
  }
  const visiveis = itens.filter((i) => !categoria || i.categoria === categoria)
  const alternar = (id) =>
    setMarcados((s) => {
      const n = new Set(s)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  const todosVisiveis = visiveis.every((i) => marcados.has(i.id))

  return (
    <div className="almox__aba">
      <p className="rnc__nota">Folha A4 com 24 etiquetas (3 × 8, 70 × 37 mm). O leitor de código de barras lê o código do item.</p>
      <div className="rnc__opcoes">
        {['', ...categorias].map((c) => (
          <button key={c || 'todas'} type="button" className={`rnc__opcao ${categoria === c ? 'rnc__opcao--ativa' : ''}`} onClick={() => setCategoria(c)}>
            {c || 'Todas'}
          </button>
        ))}
      </div>
      <div className="eps__periodos">
        <button
          type="button"
          className="botao botao--neutro eps__botao-topo"
          onClick={() =>
            setMarcados((s) => {
              const n = new Set(s)
              visiveis.forEach((i) => (todosVisiveis ? n.delete(i.id) : n.add(i.id)))
              return n
            })
          }
        >
          {todosVisiveis ? 'Desmarcar estes' : 'Marcar todos estes'}
        </button>
        <button type="button" className="botao botao--iniciar eps__botao-topo" onClick={gerar} disabled={marcados.size === 0 || gerando}>
          {gerando ? 'Gerando...' : `Gerar PDF (${marcados.size})`}
        </button>
      </div>
      {erro && <p className="aviso aviso--erro">{erro}</p>}
      <ul className="almox__marcar">
        {visiveis.map((i) => (
          <li key={i.id}>
            <label className="rnc__marcar">
              <input type="checkbox" checked={marcados.has(i.id)} onChange={() => alternar(i.id)} />
              <span>
                {i.codigo} · {i.nome}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Area do almoxarife: alertas, entrada, contagem, cadastro, historico, etiquetas. */
export default function TelaAlmoxarife({ dados, onMudou, onVoltar, cadastrar = null }) {
  const [aba, setAba] = useState(cadastrar ? 'itens' : 'alertas')
  // O atalho "cadastrar produto" abre o formulario uma vez; trocando de aba, vale a lista normal.
  const [atalho, setAtalho] = useState(cadastrar)
  const [entradaDe, setEntradaDe] = useState(null)
  const itens = dados.itens
  const categorias = useMemo(() => dados.categorias, [dados.categorias])

  return (
    <main className="entregas almox-admin">
      <div className="entregas__topo">
        <div>
          <h1 className="entregas__titulo">ÁREA DO ALMOXARIFE</h1>
          <p className="entregas__subtitulo">{itens.length} itens ativos no almoxarifado.</p>
        </div>
        <div className="entregas__acoes-topo">
          <button type="button" className="botao botao--neutro eps__botao-topo" onClick={onVoltar}>
            ← Voltar às saídas e devoluções
          </button>
        </div>
      </div>
      <nav className="almox__abas" aria-label="Seções do almoxarifado">
        {ABAS.map(([id, nome]) => (
          <button key={id} type="button" className={`almox__aba-botao ${aba === id ? 'almox__aba-botao--ativa' : ''}`} aria-current={aba === id ? 'page' : undefined} onClick={() => (setAba(id), setAtalho(null))}>
            {nome}
          </button>
        ))}
      </nav>
      {aba === 'alertas' && <AbaAlertas onIrParaEntrada={(i) => (setEntradaDe(i), setAba('entrada'))} />}
      {aba === 'entrada' && <AbaEntrada key={entradaDe?.id ?? 'livre'} itens={itens} inicial={entradaDe} onMudou={onMudou} />}
      {aba === 'contagem' && <AbaContagem itens={itens} categorias={categorias} onMudou={onMudou} />}
      {aba === 'itens' && <AbaItens itens={itens} categorias={categorias} onMudou={onMudou} cadastrar={atalho} />}
      {aba === 'movimentos' && <AbaMovimentos itens={itens} onMudou={onMudou} />}
      {aba === 'etiquetas' && <AbaEtiquetas itens={itens} categorias={categorias} />}
    </main>
  )
}
