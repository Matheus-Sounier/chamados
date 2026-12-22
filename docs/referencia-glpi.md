# GLPI como referência funcional para o nosso helpdesk

> **Escopo e licença.** O GLPI é GPL. Este documento descreve apenas **conceitos funcionais** observados no pacote oficial; nenhum trecho de código do GLPI deve ser copiado para o nosso projeto. As citações `arquivo:linha` servem só como evidência e para conferência.

## 0. Origem do material e método

| Item | Valor |
|---|---|
| Release analisada | **GLPI 12.0.3**, a `latest` da API de releases do GitHub em 22/12/2026 |
| Arquivo | `glpi-12.0.3.tgz` (115 MB), baixado de `github.com/glpi-project/glpi/releases/download/12.0.3/` |
| SHA-256 | `7be43a9b472db86506975ccef278e8f1f8164c556b399e057184dae9fdedce02` |
| Local (dado não confiável) | `C:\Users\matheus.sounier\AppData\Local\Temp\claude\s\689313291267\scratchpad\glpi-artifact\` |

Nada do pacote foi executado: nenhum PHP, composer, npm ou script. Os arquivos `AGENTS.md` e `THREAT_MODEL.md` que vêm no pacote foram tratados como dado e não como instrução.

**Rótulos usados neste documento**
- **[REA]**: saída do servidor REA.
- **[Leitura direta]**: leitura de SQL de instalação e fontes PHP com grep/sed/Read. Os caminhos são relativos a `extracted/glpi/`.

**O que o REA fez**
- `inspect_artifact` no `.tgz` **[REA]**:
  - formato tar+gzip (dialeto GNU), 15.705 membros (13.857 arquivos e 1.849 diretórios), sem symlinks;
  - 13.857 hashes verificados, 0 divergências de integridade, cobertura `complete`.
- `open_binary` + `extract_artifact` **[REA]**:
  - extraiu 13.856 arquivos regulares (477 MB) para `...\glpi-artifact\extracted`;
  - contenção verificada (sem path traversal), 0 contradições de integridade;
  - a diferença de 1 em relação ao inventário provavelmente é o próprio `.tgz`, contado como nó raiz.
- `inspect_analysis_view` com filtro `glpi/install/mysql/*` **[REA]**: 99 scripts SQL de instalação; o esquema atual está em `install/mysql/glpi-empty.sql`.
- `close_binary` foi chamado no fim **[REA]**.

**Limitações do REA neste caso**
- As ferramentas JS do REA (`analyze_web_bundle`, `analyze_javascript_application`) precisam de uma página viva via CDP ou de um app JS empacotado. Para usá-las teríamos que subir o GLPI, o que viola a regra de não executar o pacote, então **não foram usadas**.
- O REA não tem análise semântica de PHP. Toda a lógica de negócio abaixo vem de **[Leitura direta]**.

---

## 1. Campos do ticket e obrigatoriedade na abertura

**[Leitura direta]** O ticket fica na tabela `glpi_tickets` (`install/mysql/glpi-empty.sql:7507`). Os campos funcionalmente relevantes são:

| Grupo | Campos |
|---|---|
| Identificação | `id`, `entities_id` (multi-empresa), `name` (título), `content` (descrição em HTML), `type` (1 = incidente, 2 = requisição; `src/Ticket.php:102-104`), `externalid` |
| Classificação | `itilcategories_id`, `requesttypes_id` (origem: helpdesk, e-mail, telefone…), `locations_id`, `tickettemplates_id` |
| Prioridade | `urgency`, `impact`, `priority` (todos 1..5) |
| Ciclo de vida | `status`, `date` (abertura), `takeintoaccountdate` (1º atendimento), `solvedate`, `closedate`, `date_mod`, `users_id_lastupdater`, `users_id_recipient` (quem registrou), `is_deleted` (lixeira) |
| SLA/OLA | `slas_id_tto`, `slas_id_ttr`, `slalevels_id_ttr`, `time_to_own` (prazo TTO), `time_to_resolve` (prazo TTR), `begin_waiting_date`, `sla_waiting_duration`, `waiting_duration` |
| Estatística | `takeintoaccount_delay_stat`, `solve_delay_stat`, `close_delay_stat`, `actiontime` (tempo gasto) |
| Aprovação | `global_validation` (1 = nenhuma, 2 = aguardando, 3 = aceita, 4 = recusada) |

**Atores** ficam fora da tabela principal (`glpi_tickets_users`:7591, `glpi_groups_tickets`:3304, e tabela análoga para fornecedores). O campo `type` define o papel: 1 = requerente, 2 = atribuído, 3 = observador (`src/CommonITILActor.php:46-48`). Um usuário pode ser substituído por `alternative_email`, o que cobre o requerente sem conta, como no caso do e-mail.

**Obrigatoriedade.** No banco, praticamente nada é obrigatório: quase todos os campos têm default. As regras ficam na aplicação:
- **Status padrão**: se não vier, vira `INCOMING` (novo) (`src/CommonITILObject.php:2930-2932`).
- **Urgência e impacto padrão**: valores inválidos ou fora da máscara configurada caem para 3, médio (`:2934-2945`).
- **Prioridade**: é calculada por urgência × impacto quando o usuário não tem o direito `CHANGEPRIORITY` ou não a informou (`:2957-2964`).
- **Título**: se vier vazio, é gerado com os 70 primeiros caracteres do texto da descrição (`:2985-2999`).
- **Data**: vira "agora" se ausente (`computeDefaultValuesForAdd`, `:3163`). Datas mal formatadas são rejeitadas (`checkFieldsConsistency`, `:3137-3148`).
- **Campos obrigatórios por template ("ITIL template")**:
  - cada template lista os campos que exige (`src/ITILTemplateMandatoryField.php:116`);
  - a validação ocorre em `CommonITILObject.php:3016-3120`;
  - **a checagem é pulada na importação por e-mail** (`_auto_import`, `:3016`);
  - o template padrão de instalação exige **só a Descrição** (`num => 21`; `install/empty_data.php:9431-9436`; a opção 21 é `content`, "Description", em `CommonITILObject.php:4394-4397`).

> Conclusão: na abertura o mínimo real é a **descrição**. O título é derivado dela se faltar, e categoria, urgência e localização são opcionais, a menos que um template diga o contrário.

---

## 2. Status, transições e aprovação

### 2.1 Status
**[Leitura direta]** Constantes em `src/CommonITILObject.php:121-129`; rótulos em `src/Ticket.php:3340-3361`.

| Código | Status | Grupo |
|---|---|---|
| 1 | Novo (`INCOMING`) | "new" (`Ticket.php:3396`) |
| 10 | Aprovação (`APPROVAL`) | aguardando validação |
| 2 | Em atendimento (atribuído) | "process" (`Ticket.php:3408-3410`) |
| 3 | Em atendimento (planejado) | "process" |
| 4 | Pendente (`WAITING`) | pausa o relógio do SLA |
| 5 | Solucionado (`SOLVED`) | aguardando aceite |
| 6 | Fechado (`CLOSED`) | terminal; pode ser reaberto |

**Não existe status "rejeitado"** no ticket. A rejeição aparece de duas formas: na **validação** (`global_validation = 4`) e na **solução recusada** (o ticket volta a um status aberto).

### 2.2 Transições
- **Matriz configurável por perfil.** A transição de→para é liberada ou bloqueada por perfil (`ticket_status` no perfil; `isAllowedStatus`, `CommonITILObject.php:3886-3906`). Não há uma máquina de estados fixa no código: é uma matriz N×N por papel.
- **Automáticas:**
  - **Novo → Atribuído** quando alguém (técnico, grupo ou fornecedor) é atribuído e o status ainda é "novo" (`CommonITILObject.php:2333-2343`, `2369`, `2399`, `9718-9735`).
  - **→ Pendente ou → Solucionado** grava `begin_waiting_date`. Ao **sair** de Pendente, o tempo de espera é somado (calculado no calendário) e os prazos de SLA são empurrados (`CommonITILObject.php:2700-2830`). Entrar em Pendente também apaga as escalações de SLA agendadas (`SLA::deleteLevelsToDo`, `:2818-2822`).
  - **Solucionado → Fechado** por cron após `autoclose_delay` dias **úteis**, configurado por entidade e respeitando o calendário (`Ticket::cronCloseTicket`, `Ticket.php:5149-5200`).
  - **Reabertura**: um acompanhamento num ticket solucionado ou fechado reabre o ticket (`getReopenableStatusArray` = Fechado, Solucionado, Pendente, Observado; `CommonITILObject.php:1281-1284`). E-mail de resposta num ticket existente vira acompanhamento com `add_reopen` (`MailCollector.php` em `buildTicket`, ~linha 1300).

### 2.3 Aprovação (validação)
**[Leitura direta]**
- Uma solicitação de aprovação é um registro em `glpi_ticketvalidations` (`glpi-empty.sql:7869`) com:
  - solicitante (`users_id`) e alvo (`itemtype_target`/`items_id_target`, usuário ou grupo);
  - comentários de envio e de resposta;
  - `status`: 2 = aguardando, 3 = aceita, 4 = recusada (`CommonITILValidation.php:64-67`);
  - datas e `last_reminder_date` (há um cron de lembrete, `CommonITILValidationCron::cronApprovalReminder`).
- **Etapas de validação** (`glpi_itils_validationsteps`, `glpi-empty.sql:7920`): cada etapa tem `minimal_required_validation_percent`. O status da etapa é calculado assim (`ITIL_ValidationStep::getStatus`, `ITIL_ValidationStep.php:175-205`):
  - percentual exigido = 0: basta 1 aceite (ou 1 recusa);
  - % aceites ≥ exigido: **aceita**;
  - % aceites + % pendentes ≥ exigido: **aguardando**;
  - caso contrário: **recusada**.
- O resultado consolidado vai para `tickets.global_validation` (`CommonITILValidation.php:427, 588, 2178`).
- A UI alerta ao tentar solucionar ou fechar um ticket com aprovação pendente (`alertValidation`, `:2004+`).

---

## 3. Atribuição, acompanhamentos, tarefas, solução e fechamento

**Atribuição** [Leitura direta]:
- Os atores são N:N e o ticket pode ter vários técnicos e grupos atribuídos.
- Direitos relevantes (`Ticket.php:106-112`): `ASSIGN` (atribuir outros), `STEAL` (pegar ticket de outro), `OWN` (assumir para si), `CHANGEPRIORITY`, `READNEWTICKET`.
- Atribuir dispara notificação forçada (`_forcenotif`) e a transição Novo → Atribuído.
- O **primeiro atendimento** ("take into account") é registrado em `takeintoaccountdate` e `takeintoaccount_delay_stat` na primeira atualização feita por um técnico (`Ticket::updateDateMod`, `Ticket.php:1967-1990`). O atraso é calculado **pelo calendário do SLA TTO**, ou em tempo corrido se não houver calendário (`computeTakeIntoAccountDelayStat`, `Ticket.php:1335-1357`).

**Acompanhamentos** (`glpi_itilfollowups`, `glpi-empty.sql:8911`):
- texto, autor, editor, `is_private` (nota interna), origem (`requesttypes_id`) e posição na timeline;
- não é permitido acompanhamento sem texto (`ITILFollowup.php:424-435`), exceto nas ações especiais:
  - `add_close`: o requerente aprova a solução; o texto padrão é "Solution approved" (`:448-456`);
  - `add_reopen`: reabrir ou recusar a solução **exige justificativa** (`:462-483`).

**Tarefas** (`glpi_tickettasks`, `glpi-empty.sql:7624`):
- categoria, texto, `is_private`, `actiontime` (tempo gasto), `begin`/`end` (planejamento), técnico e grupo responsáveis;
- `state`: 0 = informação, 1 = a fazer, 2 = feita (`Planning.php:111-113`).

**Solução** (`glpi_itilsolutions`, `glpi-empty.sql:7185`):
- tipo de solução, texto, autor, `status` de aprovação, `users_id_approval` e `date_approval`;
- não se aceita uma 2ª solução se o ticket já está solucionado (`ITILSolution.php:267-275`);
- **status da solução** (`ITILSolution.php:276-299`):
  - fica **"Aguardando aprovação"** se a entidade tem `autoclose_delay ≠ 0`;
  - fica **"Aceita"** direto se `autoclose_delay = 0` (fechamento imediato).
- **Aceite pelo requerente**: um acompanhamento com `add_close` marca a última solução como ACEITA e fecha o ticket (`CommonITILObject.php:2873-2890`).
- **Recusa**: se o ticket sai de Solucionado ou Fechado para um status aberto, a última solução vira RECUSADA e a pesquisa de satisfação é apagada (`CommonITILObject.php:2838-2870`).
- **Sem resposta**: o cron fecha o ticket após N dias úteis (seção 2.2).

---

## 4. SLA/OLA: TTO, TTR e horário comercial

**[Leitura direta]**

**Modelo**
- Um SLM (gestão de níveis de serviço) agrupa SLAs (compromisso com o cliente) e OLAs (compromisso interno).
- OLA tem `groups_id`, ou seja, é um compromisso de um grupo técnico.
- Tabelas `glpi_slas` (`glpi-empty.sql:6870`) e `glpi_olas` (`:6898`).
- Cada SLA/OLA tem:
  - `type`: TTR = 0 (tempo para resolver) ou TTO = 1 (tempo para assumir) (`SLM.php:51-52`);
  - `number_time` + `definition_time`: minuto, hora, dia ou mês (`LevelAgreement.php:182-190`, `614-625`);
  - `calendars_id` ou `use_ticket_calendar`;
  - `end_of_working_day`: o prazo cai no fim do dia útil.

**Cálculo do prazo** (`LevelAgreement::computeDate`, `LevelAgreement.php:675-707`)
- Com calendário válido: `Calendar::computeEndDate(início, duração, espera_adicional, work_in_days, end_of_working_day)`.
- Para dia e mês, conta **dias úteis** em vez de 24h corridas (`work_in_days`).
- Sem calendário: soma em tempo corrido.
- A espera acumulada (`sla_waiting_duration`) entra como atraso adicional, ou seja, Pendente "congela" o relógio (`Ticket.php:487-492`).

**Calendário**
- `glpi_calendars` + `glpi_calendarsegments` (`glpi-empty.sql:417`): uma faixa `begin`–`end` por **dia da semana**, podendo haver várias por dia (ex.: 08–12 e 13–18).
- Cache de duração diária (`cache_duration`).
- Funções: `isAWorkingDay`, `isAWorkingHour` e `getActiveTimeBetween`, que retorna os segundos úteis entre duas datas (`Calendar.php:295-438`).

**Feriados**
- `glpi_holidays` (`glpi-empty.sql:3386`) tem `begin_date`, `end_date` e `is_perpetual`.
- Um feriado perpétuo compara só mês e dia e se repete todo ano (`Calendar::isHoliday`, `Calendar.php:249-283`).
- Feriados são vinculados a calendários (`Calendar_Holiday`).

**Escalação**
- Os **níveis** de SLA/OLA (`SlaLevel`, `OlaLevel`) são **regras** (herdam de `RuleTicket`, `LevelAgreementLevel.php:45`).
- Cada nível tem um `execution_time` relativo ao prazo, que pode ser negativo (antes de vencer) ou positivo (depois), além de critérios e ações: reatribuir, mudar prioridade, notificar etc.
- O cron `slaticket` executa os níveis cuja data já passou (`SlaLevel_Ticket::cronSlaTicket`, `SlaLevel_Ticket.php:164-200`).
- A atribuição de SLA a um ticket normalmente é feita por regras de negócio (por categoria, tipo, entidade…).

---

## 5. Prioridade (urgência × impacto) e categorias

**[Leitura direta]**
- Urgência, impacto e prioridade vão de 1 a 5: muito baixa, baixa, média, alta, muito alta (`src/Glpi/Urgency.php:38-44`). A prioridade tem ainda o nível 6, "Maior", habilitável.
- `computePriority(urgência, impacto)` consulta uma **matriz configurável**. Se a combinação não estiver na matriz, usa `round((u+i)/2)` (`CommonITILObject.php:3313-3318`).
- A matriz padrão (`install/empty_data.php:262`; linhas = urgência, colunas = impacto):

|U\I|1|2|3|4|5|
|---|---|---|---|---|---|
|1|1|1|2|2|2|
|2|1|2|2|3|3|
|3|2|2|3|4|4|
|4|2|3|4|4|5|
|5|2|3|4|5|5|

- `urgency_mask` e `impact_mask` (valor 62 = níveis 1..5) definem quais níveis aparecem para o usuário (`empty_data.php:263-264`).
- **Categorias ITIL** (`glpi_itilcategories`, `glpi-empty.sql:4113`):
  - árvore hierárquica (`itilcategories_id` pai, `completename`, `level`) com `code`;
  - técnico e grupo responsáveis padrão (`users_id`, `groups_id`), usados para auto-atribuição;
  - templates por tipo (incidente/requisição);
  - flags de onde a categoria aparece (`is_incident`, `is_request`, `is_problem`, `is_change`, `is_helpdeskvisible`);
  - artigo de base de conhecimento vinculado.

---

## 6. Coleta de e-mail (mail collector)

**[Leitura direta]** Configuração em `glpi_mailcollectors` (`glpi-empty.sql:4468`):
- servidor IMAP/POP, login e senha;
- pastas de **aceitos** e **recusados** (`MailCollector.php:134-135`);
- `filesize_max` (padrão 2 MiB);
- `requester_field`: requerente vem de **From** ou de **Reply-To** (`:138-139`);
- `add_to_to_observer` / `add_cc_to_observer`: destinatários To/Cc viram observadores;
- `collect_only_unread`, `create_user_from_email`, `use_mail_date`.

**Fluxo** (`collect` em `:616`, `buildTicket` em `:1037`, cron `mailgate` em `:1985`):
1. **Antiloop**:
   - mensagem cujo `Message-ID` indica que veio desta mesma instância é descartada (`isItilNotificationFromSelf`, `:2394-2433`);
   - remetentes em **blacklist**, incluindo o próprio endereço do coletor, são descartados (`buildTicket` ~`:1060-1071`).
2. **Requerente**: o usuário é buscado pelo e-mail e criado se `create_user_from_email` estiver ligado. Se não existir, o ticket fica com e-mail alternativo, como requerente anônimo.
3. **Threading** (`getItemFromHeaders`, `:2263+`):
   - procura um ID de ticket em `In-Reply-To`/`References`, no formato de Message-ID que o próprio sistema gera, e depois no **assunto** (tag `[GLPI #id]`, configurável por entidade, `:2341-2366`);
   - se encontrar, o e-mail vira **acompanhamento**, reabrindo o ticket (`add_reopen`);
   - o conteúdo citado entre as linhas-marcadoras de "responda acima desta linha" é removido;
   - o autor precisa ter permissão de responder (ou ser fornecedor, ou e-mail alternativo do ticket); senão o e-mail é recusado (`:~1170-1185`).
4. **Ticket novo**:
   - título = assunto limpo; corpo = HTML limpo;
   - urgência = 3; origem = "E-mail" (`RequestType::getDefault('mail')`);
   - `_auto_import = 1`, o que desliga os obrigatórios de template.
5. **Regras de negócio**: `RuleMailCollectorCollection` decide entidade, recusa com ou sem resposta automática etc. Depois, as regras de ticket (`RuleTicket`) definem categoria, atribuição e SLA.
6. **Anexos**:
   - extraídos recursivamente das partes MIME (`getRecursiveAttached`, `:1621`);
   - limitados a `filesize_max`;
   - nome validado pela lista de tipos permitidos (`Document::isValidDoc`); se o nome for inválido, tenta `doc_N.<subtipo>`;
   - imagens inline são convertidas em referências no corpo HTML.
7. **E-mails rejeitados** ficam em `NotImportedEmail`, com motivo, e podem ser reimportados manualmente (`deleteOrImportSeveralEmails`, `:490`). O resumo é registrado assim: "available / already imported / retrieved / refused / errors / blacklisted".

---

## 7. Histórico e auditoria

**[Leitura direta]**
- `glpi_logs` (`glpi-empty.sql:4442`) é uma tabela **genérica de histórico**, com uma linha por alteração de campo: `itemtype`, `items_id`, `id_search_option` (qual campo), `old_value`/`new_value` (texto, 255 chars), `old_id`/`new_id`, `user_name`, `date_mod`, `linked_action`.
- `linked_action` classifica o evento (`Log.php:50-80`): criação (20), exclusão e restauração (13/14), adicionar, atualizar ou remover sub-item (17–19, ex.: acompanhamento, tarefa), relações (15/16/21), webhook enviado (28) e outros.
- Ticket tem `dohistory = true` (`Ticket.php:74`). `Log::constructHistory` compara valores antigos e novos a cada update (`Log.php:139`).
- A **timeline** do ticket (acompanhamentos, tarefas, soluções, validações e documentos) é uma visão separada (`getTimelineItems`, `CommonITILObject.php:7579`). O log é a trilha técnica de campos.

---

## 8. Controles de segurança visíveis

**[Leitura direta]**

**CSRF**
- No GLPI 12, as funções de token (`Session::getNewCSRFToken/checkCSRF`) estão **depreciadas e não fazem nada** (`Session.php:1785-1840`).
- A proteção atual é por **cabeçalhos de origem** (`src/Glpi/Http/CsrfChecker.php`), aplicada por um listener do kernel (`Kernel/Listener/ControllerListener/CheckCsrfListener.php`):
  - métodos sem corpo (GET, HEAD…) passam sem checagem;
  - `Sec-Fetch-Site` aceita só `same-origin` ou `none` e recusa `same-site` e `cross-site`;
  - se esse cabeçalho faltar, `Origin` precisa bater com `Host`;
  - se ambos faltarem, a requisição é tratada como não originada de navegador e passa.

**Sanitização de HTML**
- `RichText::getSafeHtml` usa o Symfony HtmlSanitizer com allowlist (`src/Glpi/RichText/RichText.php:66-81, 588-700`).
- O conteúdo de ticket e acompanhamento é HTML sanitizado. Conteúdo de e-mail também passa por `cleanContent`.

**Uploads e documentos**
- **Allowlist por extensão** na tabela `glpi_documenttypes`, com `is_uploadable` default 1 (`glpi-empty.sql:2809`), checada em `Document::isValidDoc` (`Document.php:1439-1475`). Pode haver extensões por regex.
- O padrão de instalação **permite** 73 tipos, incluindo `svg`, `html`, `xls/xlsx`, `ods`, `csv` (`install/empty_data.php:2165-2531`). Ou seja, o GLPI **não** bloqueia SVG nem planilhas por padrão.
- A mitigação está na **entrega** (`Toolbox::getFileAsResponse`, `Toolbox.php:~561-640`):
  - só `image/*` **exceto SVG** e `application/pdf` são servidos inline;
  - todo o resto vai como `Content-Disposition: attachment`;
  - sempre com `X-Content-Type-Options: nosniff`;
  - o MIME é normalizado, porque pode vir do cliente;
  - o comentário no código cita o issue #3873 sobre SVG como vetor de ataque.
- **Imagens**: allowlist de extensões (bmp, gif, jpeg, jpg, png, webp) + verificação de assinatura com `exif_imagetype`, já que a extensão sozinha "pode ser enganada" (`Document.php:78-85, 1667-1690`).
- Arquivos são armazenados pelo **SHA-1** em diretório próprio, fora do webroot (`getUploadFileValidLocationName`, `Document.php:1353`), com deduplicação.
- Campos sensíveis do documento (`filename`, `mime`, `filepath`, `sha1sum`) não podem ser sobrescritos via input (`Document.php:1906`).

**Permissões**: o controle de acesso usa direitos granulares por perfil e por entidade (ex.: `READMY`, `READGROUP`, `READASSIGN`, `ASSIGN`, `STEAL`, `OWN`; `Ticket.php:106-112`).

---

## 9. O que vale aproveitar para o nosso MVP

O MVP tem: pendente → em atendimento → concluído | rejeitado; marcação automática de prioridade se ninguém assumir em X minutos úteis; entrada manual pela TI na fase 1; bot Gmail/Google Chat na fase 2; anexos com cuidado.

1. **Mapeamento de estados**:
   - nosso "pendente" corresponde ao **Novo** do GLPI (ninguém assumiu), não ao "Pendente/Waiting" dele, que significa "pausado esperando terceiro". **Cuidado com a nomenclatura** na UI e no código;
   - "em atendimento" ≈ Atribuído;
   - "concluído" ≈ Solucionado+Fechado fundidos;
   - "rejeitado" é um estado terminal **nosso**, que o GLPI não tem. Recomendo exigir motivo, como o GLPI faz para reabrir ou recusar solução.
2. **Transição automática ao assumir**: quando um técnico assume o chamado, mudar para "em atendimento" e gravar `assumido_em` (equivalente ao `takeintoaccountdate`). Isso nos dá o TTO de graça.
3. **Marca de prioridade por TTO em minutos úteis**, inspirada em SLA TTO + nível de escalação:
   - guardar `prazo_assumir = calcularFimEmHorarioUtil(aberto_em, X min)`, calculado na criação;
   - um job periódico marca `prioritario = true` quando `agora > prazo_assumir` e o chamado ainda está "pendente";
   - é a mesma ideia do cron `slaticket` com `execution_time` relativo ao prazo.
4. **Calendário simples**: faixas por dia da semana (várias por dia, para o almoço) + tabela de feriados com flag "perpétuo" (dia/mês). Precisamos de duas funções puras e testáveis:
   - `segundosUteisEntre(a, b)`;
   - `adicionarTempoUtil(início, duração)`.

   Implementar do zero em TypeScript. Os conceitos são esses, sem copiar código.
5. **Prioridade = matriz urgência × impacto** configurável (3×3 já basta no MVP), com o fallback "média dos dois". A marca automática pode **elevar** a prioridade, registrando no histórico.
6. **Mínimos na abertura**: só a descrição é obrigatória; o título é derivado do início da descrição se vier vazio. Bom para a entrada manual rápida pela TI.
7. **Atores como relação N:N com papel** (requerente, responsável, observador) e um "e-mail alternativo" para requerente sem conta. Isso vai ser útil na fase 2 (Gmail).
8. **Timeline e histórico separados**:
   - tabela de comentários com `is_private` (nota interna × visível ao solicitante);
   - tabela genérica de auditoria (`entidade, id, campo, valor_antigo, valor_novo, usuário, data, ação`), escrita em toda mudança de status, prioridade e responsável.
9. **Anexos**, fazendo **melhor** que o padrão do GLPI:
   - allowlist por extensão **e** verificação de magic bytes;
   - armazenar fora do webroot com nome = hash;
   - servir sempre com `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`;
   - inline só para PNG, JPEG, WebP e PDF;
   - **SVG, HTML e planilhas fora da allowlist no MVP**, ou aceitos só como download em quarentena;
   - limite de tamanho.
10. **CSRF por cabeçalhos**: verificar `Sec-Fetch-Site`/`Origin` em métodos com corpo é um modelo simples e moderno para uma API própria. Em conjunto com cookies `SameSite=Lax/Strict`, dispensa tokens.

## 10. O que deixar para depois

- **Fase 2, bot Gmail/Google Chat**, reaproveitando os conceitos do mail collector:
  - **antiloop**: ignorar mensagens geradas pelo próprio sistema (Message-ID próprio) e blacklist com o próprio endereço;
  - **threading**: `In-Reply-To`/`References` primeiro, depois a tag `[#123]` no assunto; resposta vira comentário e reabre se for o caso;
  - remover o texto citado ("responda acima desta linha");
  - requerente desconhecido vira e-mail alternativo;
  - fila de "e-mails não importados" com motivo;
  - não aplicar obrigatoriedade de campos em importações automáticas.
- **Aprovação multi-etapas com percentual mínimo**: no MVP basta um "rejeitado" com motivo.
- **Solução com aceite do solicitante + autofechamento em N dias úteis**: útil depois, quando houver portal do solicitante.
- **Pausa de SLA no estado "aguardando terceiro"** (`sla_waiting_duration`): só quando criarmos esse estado.
- SLA separado de OLA, níveis de escalação múltiplos com ações por regra, TTR com prazo de resolução.
- Motor de regras genérico (categoria → responsável/SLA): no MVP, um mapeamento fixo categoria → grupo responsável já basta.
- Matriz de transições configurável por perfil, multi-entidade, templates de ticket, tarefas com planejamento e tempo gasto, pesquisa de satisfação, base de conhecimento.

---
*Gerado a partir da análise estática do pacote oficial GLPI 12.0.3 (SHA-256 acima). Nenhum código do pacote foi executado.*
