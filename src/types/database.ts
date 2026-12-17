export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

// Tipos do banco RHOCAL CRM — espelham o schema definido no CLAUDE.md.
// Regenerar com `supabase gen types typescript` quando o schema mudar.

export type SetorTipo = 'compras' | 'comercial' | 'gestor' | 'cs'

export type PedidoStatus =
  | 'PEDIDO'
  | 'EM_COTACAO'
  | 'PEDIDO_COTADO'
  | 'APROVADO_CLIENTE'
  | 'PEDIDO_EFETUADO'
  | 'ARQUIVADO'
  | 'PERDIDO'
  | 'ENTREGUE'

export type ArquivoMotivo = 'manual' | 'inatividade'

export type AuditAcao = 'criou' | 'alterou' | 'moveu' | 'arquivou_auto' | string

export type EmpresaSlug = 'rhocal' | 'matseg'

// Etapas do funil de Oportunidades/Prospecção (fase 31). Coluna `status` é
// `text` no banco (não enum), pois o mapeamento para as Fases do Processo do
// Omie ainda depende de investigação por conta — ver CLAUDE.md fase 31.
// INATIVA (fase 42): terminal, igual GANHO/PERDIDO — oportunidade parada há
// 3+ dias sem movimentação, movida automaticamente pra fora do funil ativo
// (job fn_oportunidades_inativar_paradas). Nunca deletada (regra de ouro).
export type OportunidadeStatus =
  | 'NOVO_LEAD'
  | 'EM_CONTATO'
  | 'QUALIFICADO'
  | 'PROPOSTA'
  | 'GANHO'
  | 'PERDIDO'
  | 'INATIVA'

// `situacao` é text livre no banco (mesmo padrão de AuditAcao). Fase 39
// adicionou 'Em Execução' (vindo do cEmExecucao do ListarTarefas); fase 40
// adicionou 'Cancelada'. Só 'Realizada' e 'Cancelada' são terminais (saem
// das colunas por prazo do kanban).
export type TarefaSituacao = 'Pendente' | 'Em Execução' | 'Realizada' | 'Cancelada' | string

// Motor de Recompra Preditiva. `status` é text livre no banco (mesmo padrão
// de TarefaSituacao/AuditAcao) — os quatro valores usados pela aplicação são
// 'pendente' (default do job), 'contatado', 'convertido' e 'nao_converteu'.
export type RecompraStatus = 'pendente' | 'contatado' | 'convertido' | 'nao_converteu' | string
export type RecompraConfiabilidade = 'alta' | 'media' | 'baixa'
export type RecompraOrigemCalculo = 'historico' | 'fallback_categoria'

// Histórico de campanhas (fase 36.3). `status` tem check constraint no banco
// — só esses 3 valores.
export type CampanhaClienteStatus = 'enviado' | 'convertido' | 'nao_convertido'

export interface Database {
  public: {
    Tables: {
      empresas: {
        Row: {
          id: string
          slug: string
          nome_fantasia: string
          razao_social: string
          cnpj: string
          ie: string | null
          endereco: string
          telefone: string
          logo_path: string
          cor_primaria: string
          cor_secundaria: string | null
          criado_em: string
        }
        Insert: {
          id?: string
          slug: string
          nome_fantasia: string
          razao_social: string
          cnpj: string
          ie?: string | null
          endereco: string
          telefone: string
          logo_path: string
          cor_primaria: string
          cor_secundaria?: string | null
          criado_em?: string
        }
        Update: {
          id?: string
          slug?: string
          nome_fantasia?: string
          razao_social?: string
          cnpj?: string
          ie?: string | null
          endereco?: string
          telefone?: string
          logo_path?: string
          cor_primaria?: string
          cor_secundaria?: string | null
          criado_em?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          id: string
          nome: string
          setor: SetorTipo
          vendedor_omie_id: string | null
          ramal_mobcall: string | null
          mobcall_user_id: string | null
          ativo: boolean
          criado_em: string
        }
        Insert: {
          id: string
          nome: string
          setor: SetorTipo
          vendedor_omie_id?: string | null
          ramal_mobcall?: string | null
          mobcall_user_id?: string | null
          ativo?: boolean
          criado_em?: string
        }
        Update: {
          id?: string
          nome?: string
          setor?: SetorTipo
          vendedor_omie_id?: string | null
          ramal_mobcall?: string | null
          mobcall_user_id?: string | null
          ativo?: boolean
          criado_em?: string
        }
        Relationships: []
      }
      pedidos: {
        Row: {
          id: string
          numero: number
          cliente_nome: string
          cliente_omie_id: number | null
          cliente_telefone: string | null
          cliente_contato: string | null
          cliente_cnpj: string | null
          valor_frete: number
          modo_faturamento: string | null
          status: PedidoStatus
          previsao_chegada: string | null
          data_entrega_cliente: string | null
          data_entrega_real: string | null
          entregue_em: string | null
          dados_compra: string | null
          omie_orcamento_id: number | null
          arquivado_motivo: ArquivoMotivo | null
          motivo_perda: string | null
          orcamento_direto: boolean
          urgente: boolean
          urgente_em: string | null
          omie_convertido_pedido: boolean
          criado_por: string
          criado_em: string
          ultima_movimentacao: string
          movido_por: string | null
          empresa_id: string | null
        }
        Insert: {
          id?: string
          numero?: number
          cliente_nome: string
          cliente_omie_id?: number | null
          cliente_telefone?: string | null
          cliente_contato?: string | null
          cliente_cnpj?: string | null
          valor_frete?: number
          modo_faturamento?: string | null
          status?: PedidoStatus
          previsao_chegada?: string | null
          data_entrega_cliente?: string | null
          data_entrega_real?: string | null
          entregue_em?: string | null
          dados_compra?: string | null
          omie_orcamento_id?: number | null
          arquivado_motivo?: ArquivoMotivo | null
          motivo_perda?: string | null
          orcamento_direto?: boolean
          urgente?: boolean
          urgente_em?: string | null
          omie_convertido_pedido?: boolean
          criado_por: string
          criado_em?: string
          ultima_movimentacao?: string
          movido_por?: string | null
          empresa_id?: string | null
        }
        Update: {
          id?: string
          numero?: number
          cliente_nome?: string
          cliente_omie_id?: number | null
          cliente_telefone?: string | null
          cliente_contato?: string | null
          cliente_cnpj?: string | null
          valor_frete?: number
          modo_faturamento?: string | null
          status?: PedidoStatus
          previsao_chegada?: string | null
          data_entrega_cliente?: string | null
          data_entrega_real?: string | null
          entregue_em?: string | null
          dados_compra?: string | null
          omie_orcamento_id?: number | null
          arquivado_motivo?: ArquivoMotivo | null
          motivo_perda?: string | null
          orcamento_direto?: boolean
          urgente?: boolean
          urgente_em?: string | null
          omie_convertido_pedido?: boolean
          criado_por?: string
          criado_em?: string
          ultima_movimentacao?: string
          movido_por?: string | null
          empresa_id?: string | null
        }
        Relationships: []
      }
      pedido_itens: {
        Row: {
          id: string
          pedido_id: string
          descricao: string
          quantidade: number
          ca: string | null
          observacao: string | null
          tamanho: string | null
          numero: string | null
          cor: string | null
          custo_final: number | null
          margem_pct: number | null
          preco_venda: number | null
          codigo_produto_omie: number | null
          em_estoque: boolean
          excluido: boolean
          criado_em: string
        }
        Insert: {
          id?: string
          pedido_id: string
          descricao: string
          quantidade?: number
          ca?: string | null
          observacao?: string | null
          tamanho?: string | null
          numero?: string | null
          cor?: string | null
          custo_final?: number | null
          margem_pct?: number | null
          preco_venda?: number | null
          codigo_produto_omie?: number | null
          em_estoque?: boolean
          excluido?: boolean
          criado_em?: string
        }
        Update: {
          id?: string
          pedido_id?: string
          descricao?: string
          quantidade?: number
          ca?: string | null
          observacao?: string | null
          tamanho?: string | null
          numero?: string | null
          cor?: string | null
          custo_final?: number | null
          margem_pct?: number | null
          preco_venda?: number | null
          codigo_produto_omie?: number | null
          em_estoque?: boolean
          excluido?: boolean
          criado_em?: string
        }
        Relationships: []
      }
      cotacoes: {
        Row: {
          id: string
          item_id: string
          fornecedor: string
          preco: number
          data_cotacao: string
          validade_cotacao: string
          previsao_chegada: string | null
          vencedora: boolean
          empresa_faturou: string | null
          criado_por: string
          criado_em: string
        }
        Insert: {
          id?: string
          item_id: string
          fornecedor: string
          preco: number
          data_cotacao?: string
          validade_cotacao: string
          previsao_chegada?: string | null
          vencedora?: boolean
          empresa_faturou?: string | null
          criado_por: string
          criado_em?: string
        }
        Update: {
          id?: string
          item_id?: string
          fornecedor?: string
          preco?: number
          data_cotacao?: string
          validade_cotacao?: string
          previsao_chegada?: string | null
          vencedora?: boolean
          empresa_faturou?: string | null
          criado_por?: string
          criado_em?: string
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          id: number
          tabela: string
          registro_id: string
          acao: AuditAcao
          dados_antes: Record<string, unknown> | null
          dados_depois: Record<string, unknown> | null
          colaborador: string | null
          data_hora: string
        }
        Insert: {
          id?: number
          tabela: string
          registro_id: string
          acao: AuditAcao
          dados_antes?: Record<string, unknown> | null
          dados_depois?: Record<string, unknown> | null
          colaborador?: string | null
          data_hora?: string
        }
        Update: never
        Relationships: []
      }
      error_log: {
        Row: {
          id: number
          rota: string
          mensagem: string
          pedido_id: string | null
          colaborador: string | null
          data_hora: string
        }
        Insert: {
          id?: number
          rota: string
          mensagem: string
          pedido_id?: string | null
          colaborador?: string | null
          data_hora?: string
        }
        Update: never
        Relationships: []
      }
      oportunidades: {
        Row: {
          id: string
          numero: number
          empresa_id: string
          cliente_nome: string
          cliente_cnpj: string | null
          cliente_telefone: string | null
          cliente_contato: string | null
          origem: string | null
          temperatura: string | null
          valor_estimado: number | null
          status: OportunidadeStatus
          motivo_perda: string | null
          omie_oportunidade_id: number | null
          omie_fase_bruta: string | null
          pedido_id: string | null
          previsao_fechamento: string | null
          contato_nome: string | null
          contato_cargo: string | null
          contato_email: string | null
          contato_telefone: string | null
          whatsapp_empresa: string | null
          whatsapp_comprador: string | null
          historico_conversa: string | null
          necessidade_cliente: string | null
          origem_tarefa_id: string | null
          produto_servico: string | null
          concorrentes: string | null
          criado_por: string
          criado_em: string
          ultima_movimentacao: string
          movido_por: string | null
        }
        Insert: {
          id?: string
          numero?: number
          empresa_id: string
          cliente_nome: string
          cliente_cnpj?: string | null
          cliente_telefone?: string | null
          cliente_contato?: string | null
          origem?: string | null
          temperatura?: string | null
          valor_estimado?: number | null
          status?: OportunidadeStatus
          motivo_perda?: string | null
          omie_oportunidade_id?: number | null
          omie_fase_bruta?: string | null
          pedido_id?: string | null
          previsao_fechamento?: string | null
          contato_nome?: string | null
          contato_cargo?: string | null
          contato_email?: string | null
          contato_telefone?: string | null
          whatsapp_empresa?: string | null
          whatsapp_comprador?: string | null
          historico_conversa?: string | null
          necessidade_cliente?: string | null
          origem_tarefa_id?: string | null
          produto_servico?: string | null
          concorrentes?: string | null
          criado_por: string
          criado_em?: string
          ultima_movimentacao?: string
          movido_por?: string | null
        }
        Update: {
          id?: string
          numero?: number
          empresa_id?: string
          cliente_nome?: string
          cliente_cnpj?: string | null
          cliente_telefone?: string | null
          cliente_contato?: string | null
          origem?: string | null
          temperatura?: string | null
          valor_estimado?: number | null
          status?: OportunidadeStatus
          motivo_perda?: string | null
          omie_oportunidade_id?: number | null
          omie_fase_bruta?: string | null
          pedido_id?: string | null
          previsao_fechamento?: string | null
          contato_nome?: string | null
          contato_cargo?: string | null
          contato_email?: string | null
          contato_telefone?: string | null
          whatsapp_empresa?: string | null
          whatsapp_comprador?: string | null
          historico_conversa?: string | null
          necessidade_cliente?: string | null
          origem_tarefa_id?: string | null
          produto_servico?: string | null
          concorrentes?: string | null
          criado_por?: string
          criado_em?: string
          ultima_movimentacao?: string
          movido_por?: string | null
        }
        Relationships: []
      }
      tarefas: {
        Row: {
          id: string
          oportunidade_id: string | null
          pedido_id: string | null
          descricao: string
          responsavel: string | null
          data_prevista: string | null
          hora_prevista: string | null
          concluida: boolean
          tipo: string | null
          situacao: TarefaSituacao
          importante: boolean
          urgente: boolean
          omie_tarefa_id: number | null
          empresa_id: string | null
          descricao_completa_omie: string | null
          notificar_em: string
          excluida: boolean
          excluida_em: string | null
          excluida_por: string | null
          cliente_nome: string | null
          cliente_telefone: string | null
          cliente_cnpj: string | null
          contato_nome: string | null
          contato_cargo: string | null
          contato_email: string | null
          contato_telefone: string | null
          whatsapp_empresa: string | null
          whatsapp_comprador: string | null
          historico_conversa: string | null
          necessidade_cliente: string | null
          motivo_conclusao: string | null
          criado_por: string
          criado_em: string
          concluida_por: string | null
          concluida_em: string | null
        }
        Insert: {
          id?: string
          oportunidade_id?: string | null
          pedido_id?: string | null
          descricao: string
          responsavel?: string | null
          data_prevista?: string | null
          hora_prevista?: string | null
          concluida?: boolean
          tipo?: string | null
          situacao?: TarefaSituacao
          importante?: boolean
          urgente?: boolean
          omie_tarefa_id?: number | null
          empresa_id?: string | null
          descricao_completa_omie?: string | null
          notificar_em?: string
          excluida?: boolean
          excluida_em?: string | null
          excluida_por?: string | null
          cliente_nome?: string | null
          cliente_telefone?: string | null
          cliente_cnpj?: string | null
          contato_nome?: string | null
          contato_cargo?: string | null
          contato_email?: string | null
          contato_telefone?: string | null
          whatsapp_empresa?: string | null
          whatsapp_comprador?: string | null
          historico_conversa?: string | null
          necessidade_cliente?: string | null
          motivo_conclusao?: string | null
          concluida_por?: string | null
          concluida_em?: string | null
          criado_por: string
          criado_em?: string
        }
        Update: {
          id?: string
          oportunidade_id?: string | null
          pedido_id?: string | null
          descricao?: string
          responsavel?: string | null
          data_prevista?: string | null
          hora_prevista?: string | null
          concluida?: boolean
          tipo?: string | null
          situacao?: TarefaSituacao
          importante?: boolean
          urgente?: boolean
          omie_tarefa_id?: number | null
          empresa_id?: string | null
          descricao_completa_omie?: string | null
          notificar_em?: string
          excluida?: boolean
          excluida_em?: string | null
          excluida_por?: string | null
          cliente_nome?: string | null
          cliente_telefone?: string | null
          cliente_cnpj?: string | null
          contato_nome?: string | null
          contato_cargo?: string | null
          contato_email?: string | null
          contato_telefone?: string | null
          whatsapp_empresa?: string | null
          whatsapp_comprador?: string | null
          historico_conversa?: string | null
          necessidade_cliente?: string | null
          motivo_conclusao?: string | null
          concluida_por?: string | null
          concluida_em?: string | null
          criado_por?: string
          criado_em?: string
        }
        Relationships: []
      }
      chamadas: {
        Row: {
          id: string
          mobcall_call_id: string | null
          direcao: string
          status: string
          numero_origem: string | null
          numero_destino: string | null
          duracao_segundos: number | null
          oportunidade_id: string | null
          usuario_id: string | null
          empresa_id: string | null
          iniciada_em: string | null
          finalizada_em: string | null
          payload_bruto: Record<string, unknown> | null
          criado_em: string
        }
        Insert: {
          id?: string
          mobcall_call_id?: string | null
          direcao: string
          status?: string
          numero_origem?: string | null
          numero_destino?: string | null
          duracao_segundos?: number | null
          oportunidade_id?: string | null
          usuario_id?: string | null
          empresa_id?: string | null
          iniciada_em?: string | null
          finalizada_em?: string | null
          payload_bruto?: Record<string, unknown> | null
          criado_em?: string
        }
        Update: {
          id?: string
          mobcall_call_id?: string | null
          direcao?: string
          status?: string
          numero_origem?: string | null
          numero_destino?: string | null
          duracao_segundos?: number | null
          oportunidade_id?: string | null
          usuario_id?: string | null
          empresa_id?: string | null
          iniciada_em?: string | null
          finalizada_em?: string | null
          payload_bruto?: Record<string, unknown> | null
          criado_em?: string
        }
        Relationships: []
      }
      tipos_tarefa: {
        Row: {
          id: string
          nome: string
          criado_por: string | null
          criado_em: string
        }
        Insert: {
          id?: string
          nome: string
          criado_por?: string | null
          criado_em?: string
        }
        Update: {
          id?: string
          nome?: string
          criado_por?: string | null
          criado_em?: string
        }
        Relationships: []
      }
      clientes: {
        Row: {
          id: string
          razao_social: string
          nome_fantasia: string | null
          cnpj: string | null
          telefone: string | null
          contato: string | null
          email: string | null
          endereco: string | null
          endereco_numero: string | null
          bairro: string | null
          cidade: string | null
          estado: string | null
          cep: string | null
          observacoes: string | null
          omie_bloqueado: boolean
          omie_bloqueio_motivo: string | null
          omie_bloqueio_verificado_em: string | null
          omie_cliente_id: number | null
          empresa_id: string | null
          criado_por: string | null
          criado_em: string
          atualizado_em: string
        }
        Insert: {
          id?: string
          razao_social: string
          nome_fantasia?: string | null
          cnpj?: string | null
          telefone?: string | null
          contato?: string | null
          email?: string | null
          endereco?: string | null
          endereco_numero?: string | null
          bairro?: string | null
          cidade?: string | null
          estado?: string | null
          cep?: string | null
          observacoes?: string | null
          omie_bloqueado?: boolean
          omie_bloqueio_motivo?: string | null
          omie_bloqueio_verificado_em?: string | null
          omie_cliente_id?: number | null
          empresa_id?: string | null
          criado_por?: string | null
          criado_em?: string
          atualizado_em?: string
        }
        Update: {
          id?: string
          razao_social?: string
          nome_fantasia?: string | null
          cnpj?: string | null
          telefone?: string | null
          contato?: string | null
          email?: string | null
          endereco?: string | null
          endereco_numero?: string | null
          bairro?: string | null
          cidade?: string | null
          estado?: string | null
          cep?: string | null
          observacoes?: string | null
          omie_bloqueado?: boolean
          omie_bloqueio_motivo?: string | null
          omie_bloqueio_verificado_em?: string | null
          omie_cliente_id?: number | null
          empresa_id?: string | null
          criado_por?: string | null
          criado_em?: string
          atualizado_em?: string
        }
        Relationships: []
      }
      interacoes: {
        Row: {
          id: string
          oportunidade_id: string | null
          pedido_id: string | null
          tipo: string
          resultado: string
          observacao: string | null
          registrado_por: string
          criado_em: string
        }
        Insert: {
          id?: string
          oportunidade_id?: string | null
          pedido_id?: string | null
          tipo: string
          resultado: string
          observacao?: string | null
          registrado_por: string
          criado_em?: string
        }
        Update: {
          id?: string
          oportunidade_id?: string | null
          pedido_id?: string | null
          tipo?: string
          resultado?: string
          observacao?: string | null
          registrado_por?: string
          criado_em?: string
        }
        Relationships: []
      }
      // Motor de Recompra Preditiva. Escrita real feita pelo job
      // (src/lib/recompra/sync-recompra-preditiva.ts), que roda fora deste
      // client tipado (usa @/lib/recompra/supabase-client, sem generic
      // Database, com a service role key) — aqui só o necessário pra
      // RecompraCard/HoraDeRecomprarTab lerem e atualizarem `status`,
      // `pedido_id`, `motivo_nao_conversao`.
      recompra_previsao: {
        Row: {
          id: string
          empresa_id: string
          cliente_omie_codigo: string
          cliente_nome: string
          cliente_cnpj: string | null
          item_codigo: string
          item_nome: string
          categoria: string
          ca: string | null
          origem_calculo: RecompraOrigemCalculo
          intervalo_medio_dias: number | null
          consumo_diario: number | null
          data_ultima_compra: string
          quantidade_ultima_compra: number
          dias_ate_precisar: number
          data_prevista_recompra: string
          confiabilidade: RecompraConfiabilidade
          valor_unitario_medio: number
          valor_estimado_pedido: number
          vendedor_omie_id: string | null
          vendedor_nome: string | null
          status: RecompraStatus
          ca_vencendo: boolean
          ca_data_vencimento: string | null
          pedido_id: string | null
          motivo_nao_conversao: string | null
          motivo_nao_convertido: string | null
          texto_sugerido_ia: string | null
          atualizado_em: string
        }
        Insert: {
          id?: string
          empresa_id: string
          cliente_omie_codigo: string
          cliente_nome: string
          cliente_cnpj?: string | null
          item_codigo: string
          item_nome: string
          categoria: string
          ca?: string | null
          origem_calculo: RecompraOrigemCalculo
          intervalo_medio_dias?: number | null
          consumo_diario?: number | null
          data_ultima_compra: string
          quantidade_ultima_compra: number
          dias_ate_precisar: number
          data_prevista_recompra: string
          confiabilidade: RecompraConfiabilidade
          valor_unitario_medio: number
          valor_estimado_pedido: number
          vendedor_omie_id?: string | null
          vendedor_nome?: string | null
          status?: RecompraStatus
          ca_vencendo?: boolean
          ca_data_vencimento?: string | null
          pedido_id?: string | null
          motivo_nao_conversao?: string | null
          motivo_nao_convertido?: string | null
          texto_sugerido_ia?: string | null
          atualizado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string
          cliente_omie_codigo?: string
          cliente_nome?: string
          cliente_cnpj?: string | null
          item_codigo?: string
          item_nome?: string
          categoria?: string
          ca?: string | null
          origem_calculo?: RecompraOrigemCalculo
          intervalo_medio_dias?: number | null
          consumo_diario?: number | null
          data_ultima_compra?: string
          quantidade_ultima_compra?: number
          dias_ate_precisar?: number
          data_prevista_recompra?: string
          confiabilidade?: RecompraConfiabilidade
          valor_unitario_medio?: number
          valor_estimado_pedido?: number
          vendedor_omie_id?: string | null
          vendedor_nome?: string | null
          status?: RecompraStatus
          ca_vencendo?: boolean
          ca_data_vencimento?: string | null
          pedido_id?: string | null
          motivo_nao_conversao?: string | null
          motivo_nao_convertido?: string | null
          texto_sugerido_ia?: string | null
          atualizado_em?: string
        }
        Relationships: []
      }
      itens_associados: {
        Row: {
          empresa_id: string
          item_codigo_principal: string
          item_codigo_associado: string
          nome_associado: string
          vezes_juntos: number
          total_pedidos_com_principal: number
          frequencia_conjunta: number
          atualizado_em: string
        }
        Insert: {
          empresa_id: string
          item_codigo_principal: string
          item_codigo_associado: string
          nome_associado: string
          vezes_juntos: number
          total_pedidos_com_principal: number
          frequencia_conjunta: number
          atualizado_em?: string
        }
        Update: {
          empresa_id?: string
          item_codigo_principal?: string
          item_codigo_associado?: string
          nome_associado?: string
          vezes_juntos?: number
          total_pedidos_com_principal?: number
          frequencia_conjunta?: number
          atualizado_em?: string
        }
        Relationships: []
      }
      campanhas: {
        Row: {
          id: string
          empresa_id: string
          nome: string
          descricao: string | null
          filtros_aplicados: Record<string, unknown> | null
          total_clientes: number
          criado_por: string
          criado_em: string
        }
        Insert: {
          id?: string
          empresa_id: string
          nome: string
          descricao?: string | null
          filtros_aplicados?: Record<string, unknown> | null
          total_clientes: number
          criado_por: string
          criado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string
          nome?: string
          descricao?: string | null
          filtros_aplicados?: Record<string, unknown> | null
          total_clientes?: number
          criado_por?: string
          criado_em?: string
        }
        Relationships: []
      }
      campanha_clientes: {
        Row: {
          id: string
          campanha_id: string
          cliente_omie_codigo: string | null
          cliente_nome: string
          cliente_cnpj: string | null
          status: CampanhaClienteStatus
          convertido_em: string | null
          pedido_id: string | null
          whatsapp_enviado_em: string | null
          whatsapp_enviado_por: string | null
        }
        Insert: {
          id?: string
          campanha_id: string
          cliente_omie_codigo?: string | null
          cliente_nome: string
          cliente_cnpj?: string | null
          status?: CampanhaClienteStatus
          convertido_em?: string | null
          pedido_id?: string | null
          whatsapp_enviado_em?: string | null
          whatsapp_enviado_por?: string | null
        }
        Update: {
          id?: string
          campanha_id?: string
          cliente_omie_codigo?: string | null
          cliente_nome?: string
          cliente_cnpj?: string | null
          status?: CampanhaClienteStatus
          convertido_em?: string | null
          pedido_id?: string | null
          whatsapp_enviado_em?: string | null
          whatsapp_enviado_por?: string | null
        }
        Relationships: []
      }
      metas_comerciais: {
        Row: {
          id: string
          empresa_id: string
          funcionario_id: string | null
          ano: number
          mes: number
          valor_meta: number
          dias_uteis_ajuste: number | null
          criado_por: string
          criado_em: string
          atualizado_em: string
        }
        Insert: {
          id?: string
          empresa_id: string
          funcionario_id?: string | null
          ano: number
          mes: number
          valor_meta?: number
          dias_uteis_ajuste?: number | null
          criado_por: string
          criado_em?: string
          atualizado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string
          funcionario_id?: string | null
          ano?: number
          mes?: number
          valor_meta?: number
          dias_uteis_ajuste?: number | null
          criado_por?: string
          criado_em?: string
          atualizado_em?: string
        }
        Relationships: []
      }
      newsroom_comunicados: {
        Row: {
          id: string
          titulo: string
          corpo: string
          tipo: string
          exibicao: string
          exige_confirmacao: boolean
          fixado: boolean
          inicio_em: string
          fim_em: string | null
          prazo_ciencia_em: string | null
          status: string
          link_video: string | null
          versao: number
          criado_por: string | null
          criado_em: string
          atualizado_em: string
          recorrencia: string | null
          recorrencia_dia: number | null
          recorrencia_hora: string | null
          enquete: Json | null
          quiz: Json | null
          destaque_usuario_id: string | null
          contexto_rota: string | null
          na_base: boolean
          categoria: string | null
        }
        Insert: {
          id?: string
          titulo: string
          corpo: string
          tipo: string
          exibicao: string
          exige_confirmacao?: boolean
          fixado?: boolean
          inicio_em?: string
          fim_em?: string | null
          prazo_ciencia_em?: string | null
          status?: string
          link_video?: string | null
          versao?: number
          criado_por?: string | null
          criado_em?: string
          atualizado_em?: string
          recorrencia?: string | null
          recorrencia_dia?: number | null
          recorrencia_hora?: string | null
          enquete?: Json | null
          quiz?: Json | null
          destaque_usuario_id?: string | null
          contexto_rota?: string | null
          na_base?: boolean
          categoria?: string | null
        }
        Update: {
          titulo?: string
          corpo?: string
          tipo?: string
          exibicao?: string
          exige_confirmacao?: boolean
          fixado?: boolean
          inicio_em?: string
          fim_em?: string | null
          prazo_ciencia_em?: string | null
          status?: string
          link_video?: string | null
          versao?: number
          atualizado_em?: string
          recorrencia?: string | null
          recorrencia_dia?: number | null
          recorrencia_hora?: string | null
          enquete?: Json | null
          quiz?: Json | null
          destaque_usuario_id?: string | null
          contexto_rota?: string | null
          na_base?: boolean
          categoria?: string | null
        }
        Relationships: []
      }
      newsroom_destinos: {
        Row: {
          id: string
          comunicado_id: string
          tipo: string
          setor: SetorTipo | null
          usuario_id: string | null
        }
        Insert: {
          id?: string
          comunicado_id: string
          tipo: string
          setor?: SetorTipo | null
          usuario_id?: string | null
        }
        Update: {
          tipo?: string
          setor?: SetorTipo | null
          usuario_id?: string | null
        }
        Relationships: []
      }
      newsroom_anexos: {
        Row: {
          id: string
          comunicado_id: string
          nome: string
          caminho: string
          mime: string | null
          tamanho: number | null
          criado_em: string
        }
        Insert: {
          id?: string
          comunicado_id: string
          nome: string
          caminho: string
          mime?: string | null
          tamanho?: number | null
          criado_em?: string
        }
        Update: {
          nome?: string
        }
        Relationships: []
      }
      newsroom_leituras: {
        Row: {
          id: string
          comunicado_id: string
          usuario_id: string
          versao: number
          lido_em: string
          ocorrencia: string
        }
        Insert: {
          id?: string
          comunicado_id: string
          usuario_id: string
          versao?: number
          lido_em?: string
          ocorrencia?: string
        }
        Update: {
          versao?: number
        }
        Relationships: []
      }
      newsroom_respostas: {
        Row: {
          id: string
          comunicado_id: string
          usuario_id: string
          versao: number
          ocorrencia: string
          dados: Json
          acertos: number | null
          total: number | null
          respondido_em: string
        }
        Insert: {
          id?: string
          comunicado_id: string
          usuario_id: string
          versao?: number
          ocorrencia?: string
          dados: Json
          acertos?: number | null
          total?: number | null
          respondido_em?: string
        }
        Update: {
          dados?: Json
        }
        Relationships: []
      }
      newsroom_reacoes: {
        Row: {
          id: string
          comunicado_id: string
          usuario_id: string
          emoji: string
          criado_em: string
        }
        Insert: {
          id?: string
          comunicado_id: string
          usuario_id: string
          emoji: string
          criado_em?: string
        }
        Update: {
          emoji?: string
        }
        Relationships: []
      }
      newsroom_comentarios: {
        Row: {
          id: string
          comunicado_id: string
          usuario_id: string
          texto: string
          criado_em: string
        }
        Insert: {
          id?: string
          comunicado_id: string
          usuario_id: string
          texto: string
          criado_em?: string
        }
        Update: {
          texto?: string
        }
        Relationships: []
      }
      newsroom_metas: {
        Row: {
          id: string
          titulo: string
          indicador: string
          meta_valor: number
          inicio: string
          fim: string
          setor: SetorTipo | null
          ativa: boolean
          criado_por: string | null
          criado_em: string
        }
        Insert: {
          id?: string
          titulo: string
          indicador: string
          meta_valor: number
          inicio: string
          fim: string
          setor?: SetorTipo | null
          ativa?: boolean
          criado_por?: string | null
          criado_em?: string
        }
        Update: {
          titulo?: string
          indicador?: string
          meta_valor?: number
          inicio?: string
          fim?: string
          setor?: SetorTipo | null
          ativa?: boolean
        }
        Relationships: []
      }
      newsroom_datas: {
        Row: {
          id: string
          tipo: string
          titulo: string
          data: string
          data_fim: string | null
          hora: string | null
          usuario_id: string | null
          anual: boolean
          criado_por: string | null
          criado_em: string
        }
        Insert: {
          id?: string
          tipo: string
          titulo: string
          data: string
          data_fim?: string | null
          hora?: string | null
          usuario_id?: string | null
          anual?: boolean
          criado_por?: string | null
          criado_em?: string
        }
        Update: {
          tipo?: string
          titulo?: string
          data?: string
          data_fim?: string | null
          hora?: string | null
          usuario_id?: string | null
          anual?: boolean
        }
        Relationships: []
      }
      newsroom_sugestoes: {
        Row: {
          id: string
          usuario_id: string | null
          anonima: boolean
          categoria: string | null
          texto: string
          status: string
          resposta: string | null
          respondido_em: string | null
          criado_em: string
        }
        Insert: {
          id?: string
          usuario_id?: string | null
          anonima?: boolean
          categoria?: string | null
          texto: string
          status?: string
          resposta?: string | null
          respondido_em?: string | null
          criado_em?: string
        }
        Update: {
          status?: string
          resposta?: string | null
          respondido_em?: string | null
        }
        Relationships: []
      }
      banco_precos: {
        Row: {
          id: string
          ca: string | null
          item_descricao: string
          fornecedor: string
          marca: string | null
          unidade: string | null
          preco: number
          quantidade_minima: number | null
          frete: number | null
          condicao_pagamento: string | null
          prazo_entrega_dias: number | null
          data_preco: string
          validade: string | null
          observacao: string | null
          origem: string
          cotacao_id: string | null
          criado_por: string | null
          criado_em: string
        }
        Insert: {
          id?: string
          ca?: string | null
          item_descricao: string
          fornecedor: string
          marca?: string | null
          unidade?: string | null
          preco: number
          quantidade_minima?: number | null
          frete?: number | null
          condicao_pagamento?: string | null
          prazo_entrega_dias?: number | null
          data_preco?: string
          validade?: string | null
          observacao?: string | null
          origem?: string
          cotacao_id?: string | null
          criado_por?: string | null
          criado_em?: string
        }
        Update: {
          ca?: string | null
          item_descricao?: string
          fornecedor?: string
          marca?: string | null
          unidade?: string | null
          preco?: number
          quantidade_minima?: number | null
          frete?: number | null
          condicao_pagamento?: string | null
          prazo_entrega_dias?: number | null
          data_preco?: string
          validade?: string | null
          observacao?: string | null
        }
        Relationships: []
      }
      cs_config: {
        Row: {
          chave: string
          valor: number
          descricao: string | null
          atualizado_em: string
          atualizado_por: string | null
        }
        Insert: {
          chave: string
          valor: number
          descricao?: string | null
          atualizado_em?: string
          atualizado_por?: string | null
        }
        Update: {
          chave?: string
          valor?: number
          descricao?: string | null
          atualizado_em?: string
          atualizado_por?: string | null
        }
        Relationships: []
      }
      produtos_custo: {
        Row: {
          id: string
          empresa_id: string
          produto_omie_id: number
          produto_codigo: string | null
          descricao: string | null
          custo_medio: number
          preco_cadastro: number
          saldo: number
          atualizado_em: string
        }
        Insert: {
          id?: string
          empresa_id: string
          produto_omie_id: number
          produto_codigo?: string | null
          descricao?: string | null
          custo_medio?: number
          preco_cadastro?: number
          saldo?: number
          atualizado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string
          produto_omie_id?: number
          produto_codigo?: string | null
          descricao?: string | null
          custo_medio?: number
          preco_cadastro?: number
          saldo?: number
          atualizado_em?: string
        }
        Relationships: []
      }
      produtos_custo_referencia: {
        Row: {
          id: string
          chave: string
          produto_omie_id: number | null
          produto_codigo: string | null
          descricao: string | null
          custo: number
          atualizado_por: string | null
          atualizado_em: string
        }
        Insert: {
          id?: string
          chave: string
          produto_omie_id?: number | null
          produto_codigo?: string | null
          descricao?: string | null
          custo: number
          atualizado_por?: string | null
          atualizado_em?: string
        }
        Update: {
          id?: string
          chave?: string
          produto_omie_id?: number | null
          produto_codigo?: string | null
          descricao?: string | null
          custo?: number
          atualizado_por?: string | null
          atualizado_em?: string
        }
        Relationships: []
      }
      vendas_notas: {
        Row: {
          id: string
          empresa_id: string
          chave: string
          tipo: string
          numero: string | null
          serie: string | null
          data_emissao: string | null
          finalidade: string | null
          cancelada: boolean
          devolucao: boolean
          intercompany: boolean
          considerar: boolean
          parte_omie_id: number | null
          parte_cnpj: string | null
          parte_nome: string | null
          pedido_omie_id: number | null
          vendedor_omie_id: number | null
          vendedor_nome: string | null
          valor_total: number
          valor_produtos: number
          bruto: Json | null
          importado_em: string
        }
        Insert: {
          id?: string
          empresa_id: string
          chave: string
          tipo: string
          numero?: string | null
          serie?: string | null
          data_emissao?: string | null
          finalidade?: string | null
          cancelada?: boolean
          devolucao?: boolean
          intercompany?: boolean
          considerar?: boolean
          parte_omie_id?: number | null
          parte_cnpj?: string | null
          parte_nome?: string | null
          pedido_omie_id?: number | null
          vendedor_omie_id?: number | null
          vendedor_nome?: string | null
          valor_total?: number
          valor_produtos?: number
          bruto?: Json | null
          importado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string
          chave?: string
          tipo?: string
          numero?: string | null
          serie?: string | null
          data_emissao?: string | null
          finalidade?: string | null
          cancelada?: boolean
          devolucao?: boolean
          intercompany?: boolean
          considerar?: boolean
          parte_omie_id?: number | null
          parte_cnpj?: string | null
          parte_nome?: string | null
          pedido_omie_id?: number | null
          vendedor_omie_id?: number | null
          vendedor_nome?: string | null
          valor_total?: number
          valor_produtos?: number
          bruto?: Json | null
          importado_em?: string
        }
        Relationships: []
      }
      vendas_notas_itens: {
        Row: {
          id: string
          nota_id: string
          empresa_id: string
          seq: number
          tipo: string
          data_emissao: string | null
          considerar: boolean
          parte_omie_id: number | null
          parte_cnpj: string | null
          parte_nome: string | null
          produto_omie_id: number | null
          produto_codigo: string | null
          descricao: string | null
          unidade: string | null
          ncm: string | null
          cfop: string | null
          quantidade: number
          valor_unitario: number
          valor_total: number
          desconto: number
          custo_unitario: number
          custo_total: number
          valor_ipi: number
          valor_st: number
          valor_frete: number
          valor_seguro: number
          valor_outras: number
          custo_entrada_unitario: number
          importado_em: string
        }
        Insert: {
          id?: string
          nota_id: string
          empresa_id: string
          seq: number
          tipo: string
          data_emissao?: string | null
          considerar?: boolean
          parte_omie_id?: number | null
          parte_cnpj?: string | null
          parte_nome?: string | null
          produto_omie_id?: number | null
          produto_codigo?: string | null
          descricao?: string | null
          unidade?: string | null
          ncm?: string | null
          cfop?: string | null
          quantidade?: number
          valor_unitario?: number
          valor_total?: number
          desconto?: number
          custo_unitario?: number
          custo_total?: number
          valor_ipi?: number
          valor_st?: number
          valor_frete?: number
          valor_seguro?: number
          valor_outras?: number
          custo_entrada_unitario?: number
          importado_em?: string
        }
        Update: {
          id?: string
          nota_id?: string
          empresa_id?: string
          seq?: number
          tipo?: string
          data_emissao?: string | null
          considerar?: boolean
          parte_omie_id?: number | null
          parte_cnpj?: string | null
          parte_nome?: string | null
          produto_omie_id?: number | null
          produto_codigo?: string | null
          descricao?: string | null
          unidade?: string | null
          ncm?: string | null
          cfop?: string | null
          quantidade?: number
          valor_unitario?: number
          valor_total?: number
          desconto?: number
          custo_unitario?: number
          custo_total?: number
          valor_ipi?: number
          valor_st?: number
          valor_frete?: number
          valor_seguro?: number
          valor_outras?: number
          custo_entrada_unitario?: number
          importado_em?: string
        }
        Relationships: []
      }
      vendas_sync: {
        Row: {
          id: string
          empresa_id: string
          referencia: string
          notas: number
          itens: number
          erro: string | null
          sincronizado_em: string
        }
        Insert: {
          id?: string
          empresa_id: string
          referencia: string
          notas?: number
          itens?: number
          erro?: string | null
          sincronizado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string
          referencia?: string
          notas?: number
          itens?: number
          erro?: string | null
          sincronizado_em?: string
        }
        Relationships: []
      }
      cliente_contatos: {
        Row: {
          id: string
          cliente_chave: string
          cliente_cnpj: string | null
          nome: string | null
          cargo: string | null
          telefone: string | null
          email: string | null
          observacao: string | null
          ativo: boolean
          criado_por: string | null
          criado_em: string
        }
        Insert: {
          id?: string
          cliente_chave: string
          cliente_cnpj?: string | null
          nome?: string | null
          cargo?: string | null
          telefone?: string | null
          email?: string | null
          observacao?: string | null
          ativo?: boolean
          criado_por?: string | null
          criado_em?: string
        }
        Update: {
          id?: string
          cliente_chave?: string
          cliente_cnpj?: string | null
          nome?: string | null
          cargo?: string | null
          telefone?: string | null
          email?: string | null
          observacao?: string | null
          ativo?: boolean
          criado_por?: string | null
          criado_em?: string
        }
        Relationships: []
      }
      cs_contatos: {
        Row: {
          id: string
          empresa_id: string | null
          cliente_chave: string
          cliente_nome: string
          cliente_cnpj: string | null
          fase: string
          canal: string | null
          status: string
          observacao: string | null
          usuario_id: string | null
          criado_em: string
          atualizado_em: string
        }
        Insert: {
          id?: string
          empresa_id?: string | null
          cliente_chave: string
          cliente_nome: string
          cliente_cnpj?: string | null
          fase: string
          canal?: string | null
          status?: string
          observacao?: string | null
          usuario_id?: string | null
          criado_em?: string
          atualizado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string | null
          cliente_chave?: string
          cliente_nome?: string
          cliente_cnpj?: string | null
          fase?: string
          canal?: string | null
          status?: string
          observacao?: string | null
          usuario_id?: string | null
          criado_em?: string
          atualizado_em?: string
        }
        Relationships: []
      }
      cs_pesquisas: {
        Row: {
          id: string
          contato_id: string
          nota: number | null
          motivos: string[]
          comentario: string | null
          p1_palavra: string | null
          p2_motivos: string[]
          p3_outros_fornecedores: boolean | null
          p3_nome: string | null
          p3_texto: string | null
          p4_mudaria: string | null
          p5_origem: string | null
          ajustes_pedido: string | null
          proxima_reposicao: string | null
          aceita_contato: boolean | null
          criado_em: string
          atualizado_em: string
        }
        Insert: {
          id?: string
          contato_id: string
          nota?: number | null
          motivos?: string[]
          comentario?: string | null
          p1_palavra?: string | null
          p2_motivos?: string[]
          p3_outros_fornecedores?: boolean | null
          p3_nome?: string | null
          p3_texto?: string | null
          p4_mudaria?: string | null
          p5_origem?: string | null
          ajustes_pedido?: string | null
          proxima_reposicao?: string | null
          aceita_contato?: boolean | null
          criado_em?: string
          atualizado_em?: string
        }
        Update: {
          id?: string
          contato_id?: string
          nota?: number | null
          motivos?: string[]
          comentario?: string | null
          p1_palavra?: string | null
          p2_motivos?: string[]
          p3_outros_fornecedores?: boolean | null
          p3_nome?: string | null
          p3_texto?: string | null
          p4_mudaria?: string | null
          p5_origem?: string | null
          ajustes_pedido?: string | null
          proxima_reposicao?: string | null
          aceita_contato?: boolean | null
          criado_em?: string
          atualizado_em?: string
        }
        Relationships: []
      }
      cs_reclamacoes: {
        Row: {
          id: string
          empresa_id: string | null
          contato_id: string | null
          cliente_nome: string
          cliente_cnpj: string | null
          categoria: string
          descricao: string | null
          area_responsavel: string
          status: string
          aberta_em: string
          prazo_em: string
          solucao: string | null
          retorno_em: string | null
          criado_por: string | null
          atualizado_em: string
        }
        Insert: {
          id?: string
          empresa_id?: string | null
          contato_id?: string | null
          cliente_nome: string
          cliente_cnpj?: string | null
          categoria: string
          descricao?: string | null
          area_responsavel: string
          status?: string
          aberta_em?: string
          prazo_em: string
          solucao?: string | null
          retorno_em?: string | null
          criado_por?: string | null
          atualizado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string | null
          contato_id?: string | null
          cliente_nome?: string
          cliente_cnpj?: string | null
          categoria?: string
          descricao?: string | null
          area_responsavel?: string
          status?: string
          aberta_em?: string
          prazo_em?: string
          solucao?: string | null
          retorno_em?: string | null
          criado_por?: string | null
          atualizado_em?: string
        }
        Relationships: []
      }
      cs_repasses: {
        Row: {
          id: string
          empresa_id: string | null
          contato_id: string | null
          cliente_nome: string
          cliente_cnpj: string | null
          destino: string
          destinatario_id: string | null
          resumo: string
          resultado: string
          valor: number | null
          criado_por: string | null
          criado_em: string
          resolvido_por: string | null
          resolvido_em: string | null
          atualizado_em: string
        }
        Insert: {
          id?: string
          empresa_id?: string | null
          contato_id?: string | null
          cliente_nome: string
          cliente_cnpj?: string | null
          destino: string
          destinatario_id?: string | null
          resumo: string
          resultado?: string
          valor?: number | null
          criado_por?: string | null
          criado_em?: string
          resolvido_por?: string | null
          resolvido_em?: string | null
          atualizado_em?: string
        }
        Update: {
          id?: string
          empresa_id?: string | null
          contato_id?: string | null
          cliente_nome?: string
          cliente_cnpj?: string | null
          destino?: string
          destinatario_id?: string | null
          resumo?: string
          resultado?: string
          valor?: number | null
          criado_por?: string | null
          criado_em?: string
          resolvido_por?: string | null
          resolvido_em?: string | null
          atualizado_em?: string
        }
        Relationships: []
      }
    }
    Views: {
      v_recompra_priorizada: {
        Row: {
          id: string
          empresa_id: string
          cliente_omie_codigo: string
          cliente_nome: string
          cliente_cnpj: string | null
          item_codigo: string
          item_nome: string
          categoria: string
          ca: string | null
          origem_calculo: RecompraOrigemCalculo
          intervalo_medio_dias: number | null
          consumo_diario: number | null
          data_ultima_compra: string
          quantidade_ultima_compra: number
          dias_ate_precisar: number
          data_prevista_recompra: string
          confiabilidade: RecompraConfiabilidade
          valor_unitario_medio: number
          valor_estimado_pedido: number
          vendedor_omie_id: string | null
          vendedor_nome: string | null
          status: RecompraStatus
          ca_vencendo: boolean
          ca_data_vencimento: string | null
          pedido_id: string | null
          motivo_nao_conversao: string | null
          motivo_nao_convertido: string | null
          texto_sugerido_ia: string | null
          atualizado_em: string
        }
        Relationships: []
      }
      vw_historico_ca: {
        Row: {
          ca: string | null
          descricao: string | null
          pedido_numero: number | null
          cliente_nome: string | null
          fornecedor: string | null
          preco: number | null
          data_cotacao: string | null
          validade_cotacao: string | null
          vencedora: boolean | null
          empresa_faturou: string | null
          custo_final: number | null
          status: PedidoStatus | null
          pedido_criado_em: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      cs_pedido_resumo: {
        Args: { p_pedido: string }
        Returns: Json
      }
      cs_pedidos_contatos: {
        Args: { p_omie: number | null; p_cnpjs: string[] }
        Returns: Json
      }
      cs_dados_pedidos: {
        Args: { p_empresa: string }
        Returns: Json
      }
      cs_dados_clientes: {
        Args: Record<string, never>
        Returns: Json
      }
      cs_posvenda_pedidos: {
        Args: { p_empresa: string; p_desde: string }
        Returns: Json
      }
      cs_posvenda_clientes: {
        Args: { p_empresa: string }
        Returns: Json
      }
      meu_setor: {
        Args: Record<string, never>
        Returns: SetorTipo
      }
      fn_pedidos_efetuados: {
        Args: { p_empresa_id: string }
        Returns: { pedido_id: string; efetuado_em: string }[]
      }
      fn_pedidos_marcos: {
        Args: { p_empresa_id: string }
        Returns: {
          pedido_id: string
          cotado_em: string | null
          aprovado_em: string | null
          efetuado_em: string | null
          entregue_em: string | null
        }[]
      }
    }
    Enums: {
      setor_tipo: SetorTipo
      pedido_status: PedidoStatus
      arquivo_motivo: ArquivoMotivo
    }
  }
}
