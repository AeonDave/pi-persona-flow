# Pi Persona Flow — roadmap

**Obiettivo:** capire chi lavora, dove vanno i token, quali importi sono noti e dove intervenire in Pi. Una sola dashboard locale, in sola lettura. Nessuna analisi a pagamento, nessun invio al terminale. Le fasi sono incrementali, non versioni o date promesse.

## Piano di consegna

- **P0 · Affidabilità e chiarezza.** Correggere gli esiti prima di introdurre nuove statistiche. Rendere spiegabili i dati già disponibili senza estendere il protocollo.
- **P1 · Analisi e diagnosi.** Usare lo stesso perimetro di P0 per collegare andamento, episodi e prove. Nessuna certezza dedotta dal silenzio.
- **P2 · Attribuzione.** Richiede prove strutturate per ogni nuova dimensione. Prima definire privacy, compatibilità, proprietà dei costi e deduplica; solo dopo ampliare la raccolta.

### P0 — prima consegna

- [x] 01. Distinguere le chiamate interrotte senza esito dai fallimenti espliciti.
- [x] 02. Mostrare importi presenti / campioni in ogni riga e nel riepilogo.
- [x] 03. Differenziare nessun campione, costo assente, zero riportato e importo parziale.
- [x] 04. Ordinare le sessioni per token, USD riportati o dati economici mancanti.
- [x] 05. Spiegare input, output, lettura e scrittura della cache.
- [x] 06. Separare occupazione del contesto e consumo cumulato, anche senza campioni.
- [x] 07. Dal problema alle chiamate esatte e ritorno al centro segnali, senza perdere l’ambito.
- [x] 08. Rendere espliciti filtri, Live/Review, finestra e lacune note.

### P1 — analisi senza nuova raccolta

- [x] 09. Andamento interattivo di una metrica alla volta, in ordine registrato.
- [x] 10. Dettaglio del singolo campione, senza contenuti; collegamento a Review dove disponibile.
- [x] 11. Selettore sessione/fonte anticipato in P0 per non duplicare le tabelle.
- [x] 12. Segnali ed errori sulla timeline, navigabili anche da tastiera.
- [x] 13. Durate osservate ed errori su esiti noti per strumento.
- [x] 14. Gruppi espandibili di chiamate ripetute con proprietario e run certi.
- [x] 15. Stato della connessione, delle sorgenti e del registro distinto dal lavoro degli agenti.
- [x] 16. Spiegazioni deterministiche: confronto dei leader quando distinguibili, categoria maggioritaria di token e limiti di importi e misure. Nessuna chiamata LLM.

### P2 — vincolata alle prove disponibili

- [x] 17. Provider e modello di ogni risposta, non quello selezionato al momento della lettura.
- [x] 18. Origine del prezzo: provider, catalogo o non disponibile.
- [x] 19. Reasoning come dettaglio dell’output solo se riportato, mai come ulteriore addendo.
- [x] 20. Costo del singolo run delegato quando la ricevuta lo identifica. Un council raccolto è un solo run e la riga vale per tutti i membri; lotti e script restano aggregati.
- [x] 21. Separare tentativi e fallback dentro un run delegato, con l’evento `agent.attempt` di pi-persona. Copre anche i membri di un council e i run mai raccolti. Spiega il totale, non lo aumenta. Nella sessione principale ogni risposta è già separata, con modello ed esito.
- [x] 22. Una sola fonte per la spesa dei figli: il risultato che la rendiconta. Nessuna somma con i nodi della mappa.
- [x] 23. Compattazioni e riepiloghi di ramo osservati dal vivo. Handoff, cache warming e altre voci `appendUsage` non arrivano alle estensioni: restano dichiarati come non osservati.
- [x] 24. Storico su disco: **non ora**, vedi sotto.

**Contratto del punto 21** (`agent.attempt`, evento comune v2, documentato in `pi-persona/docs/TELEMETRY.md`): `agentId`, `attempt` da 1, `status` (`done`, `failed`, `stopped`), `model` e `failureKind` facoltativi, `input`, `output`, `cacheRead`, `cacheWrite` obbligatori, `costUsd` solo se maggiore di zero. Persona lo emette una volta per chiamata al motore, sotto ogni somma. L’ordinale rivela i tentativi persi. Flow confronta tentativi e ricevuta e segnala le differenze, ma non li somma mai. Restano fuori l’handoff e altre voci `appendUsage`, che non hanno un worker. **Ordine di rilascio:** prima un commit pubblico di Persona, poi il riferimento in CI e la versione di Flow.

### Verifica della proposta e collegamenti dato ↔ interfaccia

Rilettura della proposta e delle 18 scelte della ricerca contro il codice, dopo P2. Colmato:

- [x] Confronto per nome dello strumento: chiamate, fallimenti su esiti noti, media e massimo (13).
- [x] Gerarchia dei subagenti in Trace, solo da relazioni dichiarate.
- [x] Efficienza in Usage: quota di input dalla cache e importo medio per milione di token, senza parlare di risparmio.
- [x] Perché meno token possono costare di più, detto accanto al confronto (16).
- [x] Produttore muto, contesto quasi pieno e run senza ricevuta spiegati a parole nell’inspector (16).
- [x] Periodo osservato sempre visibile in Usage.
- [x] Ogni nodo porta alle proprie righe in Trace, Traffic e Usage, e ritorno al punto di partenza.
- [x] Da campione, riga, strumento, attività in background e flusso muto si torna al nodo che li ha prodotti.
- [x] Campi ricevuti ma mai mostrati: versione del produttore, motivo di chiusura, ultimo stato dichiarato, Exocom.
- [x] La frase che confronta le sessioni precede il grafico e affianca i fatti senza indicare una causa.
- Non mostrati per scelta: il colore della persona, perché sulla mappa il colore indica lo stato, e l’identificativo tecnico degli eventi.
- [x] Contrasto misurato su 10 schermate: nessun testo sotto 4,5:1. Uno screen reader reale non è stato provato.

**Decisione sullo storico (24).** Flow resta in memoria. I file di sessione di Pi conservano già i consumi e strumenti come pi-session-kit li leggono: un secondo archivio aggiungerebbe consenso, conservazione, cancellazione e deduplica per dati parziali, raccolti solo mentre Flow è collegato. Da riaprire se serve confrontare periodi e Pi espone un totale di sessione alle estensioni.

### Navigazione da preservare

| Superficie | Domanda |
|---|---|
| Map | Chi sta lavorando e con chi comunica? |
| Trace | Che cosa è successo, con quali durate ed esiti? |
| Traffic | Quali richieste, risposte e problemi di consegna sono osservabili? |
| Usage | Quali sessioni spiegano token, cache e importi? Che cosa manca? |
| Needs attention | Quale evidenza richiede attenzione? Dove verificarla? |

### Come provare P1

- **Usage** → scegliere la metrica e una barra → **Review sample**. Oltre le 120 posizioni resta disponibile il dettaglio, non il salto. Un filtro persona senza prove al cursore non viene allargato automaticamente.
- **Trace → Tools** → scegliere il proprietario ed espandere un gruppo. La media indica il numero di durate misurate, il rapporto di errore usa solo gli esiti noti.
- **Timeline** → segnale precedente o successivo. Gli indicatori si riferiscono alla finestra del workspace, non al numero di problemi attivi.
- **Telemetry health** dal collegamento in alto → distinguere sessioni collegate, stream, silenzio e limiti del registro. In Review il silenzio non è ricostruito.

## Base di partenza e confronto

Studio del 31 dicembre 2026 · [Flow 0.4.4, revisione 83e0bd0](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/README.md) · la descrizione iniziale e le prove sintetiche si riferiscono a questa revisione, prima delle modifiche.

**Decisione consigliata:** mantenere Map come ingresso senza prefiltrare la sessione d’apertura: tutti gli stream attivi del workspace, più il conteggio di tutte le sessioni Pi collegate. Una Pi priva di produttore non crea un nodo fittizio. Prima di raccogliere altri dati, correggere il conteggio degli esiti e migliorare Usage e i collegamenti con Needs attention. La prima domanda non è quanto è grande il totale, ma **quale sessione lo spiega e quanto conosciamo del suo costo**.

## 1. Raccolta visiva: 18 schermate, 14 progetti

Scoperta via Exa e Tavily, riscontro su GitHub e documentazione dei progetti. Ho esaminato le immagini pubblicate dai progetti, non installato né misurato i prodotti concorrenti. Le immagini documentano un esempio di UI, non l’esattezza dei calcoli, l’accessibilità o lo stato della build corrente. I link al repository sono fissati alla revisione consultata; le immagini di Session Kit sono allegati GitHub, quella di Inspector è della release 1.7.0.

| Progetto e codice | Schermata originale | Cosa si vede / cosa documenta l’autore | Scelta per Flow |
|---|---|---|---|
| [yaroshevych/pi-session-kit](https://github.com/yaroshevych/pi-session-kit/tree/b5934619bb1a3a99d321de3e46d697108955cea7) | [Timeline](https://github.com/user-attachments/assets/c238426a-431f-4c0f-8eb0-eb072d33586a) | Una metrica per volta, intervallo selezionato e valori sotto al grafico. | Una sola scala per token o USD. In Flow l’asse è l’ordine registrato, non il calendario. |
| [twkrash/pi-session-inspector](https://github.com/twkrash/pi-session-inspector/tree/be010dfa0e3311a3035801bbbcdb20c54363322d) | [Copertura](https://github.com/twKrash/pi-session-inspector/releases/download/v1.7.0/overview-global-dark.png) | Il riepilogo include sessioni disponibili e non disponibili. | Mettere «2 su 3 con USD» vicino all’importo. Non chiamarlo copertura dell’intera sessione. |
| [NikiforovAll/pi-cost](https://github.com/NikiforovAll/pi-cost/tree/2c238fe375adb2e424b7802e1cdebc58ff904f00) | [Dettaglio sessione](https://raw.githubusercontent.com/NikiforovAll/pi-cost/2c238fe375adb2e424b7802e1cdebc58ff904f00/assets/session.png) | Curva del costo cumulato, barre per messaggio e tabella delle singole righe. | Espandere una sessione fino al campione anonimo; nessun contenuto. Evitare la curva se mancano importi. |
| [aicraft-sdk/sessiontrace](https://github.com/aicraft-sdk/sessiontrace/tree/a105c0283ba4a01cd0b012a3948a66252f5bdb6c) | [Diagnosi](https://raw.githubusercontent.com/aicraft-sdk/sessiontrace/a105c0283ba4a01cd0b012a3948a66252f5bdb6c/docs/images/session-debugger.png) | Contesto per chiamata, corsia con errori e lista dei problemi. | Collegare il segnale alle chiamate esatte. Niente messaggi di errore grezzi. |
| [radekwojpl2/session-observer](https://github.com/radekwojpl2/session-observer/tree/36e42a0f12cb5b3c6a4c552659b28df1db1cd2ee) | [Percorso](https://raw.githubusercontent.com/radekwojpl2/session-observer/36e42a0f12cb5b3c6a4c552659b28df1db1cd2ee/docs/route.jpg) | Rami di tool e subagenti paralleli con dettaglio laterale. | Aprire un ramo senza perdere la selezione. Solo relazioni esplicite, non simultaneità presunta. |
| [splunk/token-meter](https://github.com/splunk/token-meter/tree/f619c6c99844b6ce6e18676a4b4c2da326a27066) | [Sottoagenti](https://raw.githubusercontent.com/splunk/token-meter/f619c6c99844b6ce6e18676a4b4c2da326a27066/docs/talk/img/live-subagents.jpg) | Costo per esecuzione coperta e avviso per attribuzioni incomplete. | Tenere «non attribuito» nel riepilogo; nessuna ripartizione tra figli senza ricevute. |
| [yaroshevych/pi-session-kit](https://github.com/yaroshevych/pi-session-kit/tree/b5934619bb1a3a99d321de3e46d697108955cea7) | [Calendario](https://github.com/user-attachments/assets/ce98e1f6-9e11-423e-9fb1-c4b795f5598d) | Quattro metriche intercambiabili sulla stessa griglia di attività. | Riprendere il selettore, non un anno di celle: qui i giorni senza dati non significano inattività. |
| [irfansofyana/pi-stats-ext](https://github.com/irfansofyana/pi-stats-ext/tree/572574a039fe7bba4af6caceea4ba0af6067f5b0) | [Sintesi](https://raw.githubusercontent.com/irfansofyana/pi-stats-ext/572574a039fe7bba4af6caceea4ba0af6067f5b0/docs/img/pi-stats-overview.png) | Distingue token nuovi, cache e spesa; commenti brevi sotto i valori. | Usare spiegazioni verificabili con formula. Evitare consigli di cambio modello basati solo sui volumi. |
| [irfansofyana/pi-stats-ext](https://github.com/irfansofyana/pi-stats-ext/tree/572574a039fe7bba4af6caceea4ba0af6067f5b0) | [Modelli](https://raw.githubusercontent.com/irfansofyana/pi-stats-ext/572574a039fe7bba4af6caceea4ba0af6067f5b0/docs/img/pi-stats-dashboard.png) | Tabella compatta per quota, costo e cache; alcune celle sono n/a. | Una vista per modello richiede il modello della risposta. Non usare il modello attualmente selezionato. |
| [mrexodia/agent-cost-dashboard](https://github.com/mrexodia/agent-cost-dashboard/tree/5868bc12706cceacfac4eda56c7d07163225160f) | [Quote](https://raw.githubusercontent.com/mrexodia/agent-cost-dashboard/5868bc12706cceacfac4eda56c7d07163225160f/screenshots/model-stats.png) | Tabella per modello con barra di quota e valori numerici. | Ordinamento esplicito, denominatore visibile, barre con etichette anche senza colore. |
| [mrexodia/agent-cost-dashboard](https://github.com/mrexodia/agent-cost-dashboard/tree/5868bc12706cceacfac4eda56c7d07163225160f) | [Tool](https://raw.githubusercontent.com/mrexodia/agent-cost-dashboard/5868bc12706cceacfac4eda56c7d07163225160f/screenshots/tool-stats.png) | Chiamate, tempo ed errori hanno colonne separate. | Errori su esiti noti, durate solo se riportate. Il tempo sommato non è il tempo trascorso. |
| [radekwojpl2/session-observer](https://github.com/radekwojpl2/session-observer/tree/36e42a0f12cb5b3c6a4c552659b28df1db1cd2ee) | [Uso](https://raw.githubusercontent.com/radekwojpl2/session-observer/36e42a0f12cb5b3c6a4c552659b28df1db1cd2ee/docs/usage.jpg) | Un filtro comune, un grafico e più classifiche dello stesso periodo. | Un solo insieme filtrato per totale, classifica e dettaglio. Non affiancare quattro classifiche. |
| [mralifakbar/pi-usage-dashboard](https://github.com/mralifakbar/pi-usage-dashboard/tree/0feca1ef03a4146736e7faaeb338e59420675a8b) | [Andamento](https://raw.githubusercontent.com/mralifakbar/pi-usage-dashboard/0feca1ef03a4146736e7faaeb338e59420675a8b/docs/preview.png) | Serie temporale con variazione del periodo e confronto per modello. | Tenere il periodo visibile. Evitare due scale sovrapposte per token e costo. |
| [BlackBeltTechnology/pi-agent-dashboard](https://github.com/BlackBeltTechnology/pi-agent-dashboard/tree/90f7117b99ae8f9df9624205e7575a94e02cb32d) | [Sessioni](https://raw.githubusercontent.com/BlackBeltTechnology/pi-agent-dashboard/90f7117b99ae8f9df9624205e7575a94e02cb32d/docs/screenshots/readme-overview.png) | Elenco persistente delle sessioni e vista di dettaglio affiancata. | Lasciare visibili le altre sessioni. Non incorporare comandi o conversazioni nel browser. |
| [mprokopov/pi-otel-telemetry](https://github.com/mprokopov/pi-otel-telemetry/tree/0beaa10e5bf82865260fccd3b4bc95c117d8238f) | [Telemetria](https://raw.githubusercontent.com/mprokopov/pi-otel-telemetry/0beaa10e5bf82865260fccd3b4bc95c117d8238f/docs/screenshot.png) | Panoramica Grafana con token, errori e durata delle chiamate. | Separare problemi e prestazioni. Non richiedere un collector o nuovi servizi. |
| [ygncode/pi-insights](https://github.com/ygncode/pi-insights/tree/efe137cb187140685b0db4c5f825d09104e1c4d2) | [Attività](https://raw.githubusercontent.com/ygncode/pi-insights/efe137cb187140685b0db4c5f825d09104e1c4d2/assets/pi-insights-01-overview.png) | Calendario con selezione fra sessioni, token e costo nel grafico sottostante. | Riutilizzare lo spazio per la metrica scelta, evitando statistiche annuali senza storico. |
| [last-brain-cell/ContextViz](https://github.com/last-brain-cell/ContextViz/tree/eb5f4d71ededd8fc590cf1f44762439dcea54bb1) | [Contesto](https://raw.githubusercontent.com/last-brain-cell/ContextViz/eb5f4d71ededd8fc590cf1f44762439dcea54bb1/site/shots/context-xray.png) | Vista della composizione del contesto e ripartizione per categorie stimata dal testo. | Distinguere composizione e occupazione. Non leggere i prompt per stimare file, istruzioni o storia. |
| [superbasedapp/observer](https://github.com/superbasedapp/observer/tree/5f5b9338ea88f4ad5dfbd2e2792cf9a26ab92f29) | [Previsioni](https://raw.githubusercontent.com/superbasedapp/observer/5f5b9338ea88f4ad5dfbd2e2792cf9a26ab92f29/docs/assets/screenshots/session-cost-and-limits.png) | La vista mostra un intervallo di costo previsto per il messaggio successivo. | Controesempio: senza basi comparabili, tariffe e storico adeguati, non prevedere la spesa. |

### Quattro differenze che cambiano il progetto

1. **Pi Session Kit, quello di yaroshevych.** [Il codice](https://github.com/yaroshevych/pi-session-kit/blob/b5934619bb1a3a99d321de3e46d697108955cea7/session-analytics.ts#L367-L392) conta separatamente record di uso e record con costo; [per gli assistenti importati](https://github.com/yaroshevych/pi-session-kit/blob/b5934619bb1a3a99d321de3e46d697108955cea7/session-analytics.ts#L477-L485) può conservare i token scartando il costo. È un ottimo modello di lettura. Non adottare la sua [deduplica per sessionId](https://github.com/yaroshevych/pi-session-kit/blob/b5934619bb1a3a99d321de3e46d697108955cea7/session-analytics.ts#L829-L834) per gli stream di Flow, né la scansione degli archivi. [Il pacchetto di nredd](https://github.com/nredd/pi-harness/blob/c53128f15f1c62c4f1274a48bc3398b8287294ce/packages/session-kit/README.md#L59-L61) è un altro progetto, non una conferma indipendente del primo.
2. **Pi Session Inspector.** L’[ADR 0017](https://github.com/twkrash/pi-session-inspector/blob/be010dfa0e3311a3035801bbbcdb20c54363322d/docs/architecture/adr/0017-report-coverage-attribution-and-navigation.md#L9-L27) descrive due errori reali di progettazione: una somma parziale presentata come totale, e una selezione temporale applicata al grafico ma non alle tabelle. Regola per Flow: una sola selezione a monte, frazioni solo con denominatore noto. Il suo [contratto](https://github.com/twkrash/pi-session-inspector/blob/be010dfa0e3311a3035801bbbcdb20c54363322d/README.md#L126-L144) tratta zero e assenza separatamente.
3. **Attribuzione.** [Session Observer](https://github.com/radekwojpl2/session-observer/blob/36e42a0f12cb5b3c6a4c552659b28df1db1cd2ee/README.md#L196-L201) distingue prezzi API e abbonamenti. [ContextViz](https://github.com/last-brain-cell/ContextViz/blob/eb5f4d71ededd8fc590cf1f44762439dcea54bb1/README.md#L109-L117) riconcilia categorie *stimate dal testo* con il totale. Non è replicabile con la privacy di Flow: dire «86.000 letti dalla cache» è lecito, dire «86.000 prodotti da quel file» no.
4. **Diagnosi.** [Langfuse](https://langfuse.com/docs/observability/features/agent-graphs#view-modes-aggregated-and-expanded) distingue ripetizioni raggruppate e singole invocazioni; [Laminar](https://docs.laminar.sh/platform/viewing-traces) comprime le esecuzioni figlie. In Flow raggruppare solo per identità verificata e conservare il percorso verso il singolo evento, senza trascrizioni. [Questo esempio Pi/Grafana](https://github.com/MansoorMajeed/coding-agent-observability/blob/5c4abab1654cb2fc38fa1c28782397d1c2502f94/README.md#L71-L79) esplicita quali filtri non si applicano ai tool: ottimo modello per le note locali.

Altri contratti utili: [ccusage, modalità di costo](https://ccusage.com/guide/cost-modes) separa valori memorizzati e ricalcolati; non copiare il contributo numerico zero per gli assenti senza segnalare la copertura. [Langfuse, contatori disgiunti](https://langfuse.com/docs/observability/features/token-and-cost-tracking#usage-details-contract) spiega il rischio di contare la cache due volte. Un servizio di quote come [pi-usage](https://github.com/mtrojnar/pi-usage/blob/5ef52713812e1f297a9232b207877199b026ef4e/README.md) interroga endpoint dei provider: la quota non si ricava dai token di Flow.

## 2. Cosa esiste e dove si perde informazione

- [Navigazione e Scope](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/README.md#reading-a-session): il numero in testa riguarda le **sessioni Pi collegate in tutti i workspace**, Streams riguarda i produttori visibili; Usage, se non filtrato, comprende anche sessioni chiuse trattenute e Pi senza Persona. Il canale filtra i messaggi, non i token. Una persona seleziona sessioni, non la spesa individuale di un worker. Non presentare questi numeri come se fossero lo stesso insieme.
- [Osservatore](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/src/usage.ts#L8-L35) → [schema](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/shared/protocol.ts#L81-L90) → [validazione](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/shared/protocol.ts#L244-L263): solo nuovi `message_end` con `usage` di assistant o toolResult durante il collegamento. Il produttore ha una sequenza per attachment; `payload.piSessionId` è distinto da `event.sessionId`. Non si leggono le conversazioni per ricostruire il passato.
- [Aggregazione](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/web/src/observations.ts#L5-L40) e [Usage](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/web/src/Usage.tsx#L12-L71) già distinguono prezzo assente e zero, mostrano quattro contatori e due tabelle degli stessi campioni. La frazione è nel riepilogo, non in ogni riga; la tabella delle sessioni segue l’ordine di inserimento. Il selettore restituisce solo il payload: perde l’identità dell’evento per un futuro dettaglio. [Inspector](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/web/src/Inspector.tsx#L101-L109) riusa già il riepilogo.
- [Needs attention](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/README.md#reading-alerts) **ha già** Active, Acknowledged, History, suggerimenti, Trace/Traffic/Usage, Locate e Inspect. [Trace](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/web/src/Activity.tsx#L48-L92) segue le chiamate esatte. Serve rendere visibili il motivo, la sequenza e il ritorno, non aggiungere un altro centro di allarmi.
- [Replay](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/web/src/state.ts#L309-L320) e [riduzione](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/web/src/state.ts#L354-L385): slider sulle ultime **120 posizioni**, registro limitato a [5.000 eventi](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/src/reducer.ts#L96) in totale, condivisi tra i diversi tipi. Il prefisso esaminato può contenere più campioni dello slider. Non tutti i punti sono navigabili con Replay. Un salto di sequenza non misura il numero di messaggi con consumo persi.

### Dove vanno davvero i token e i dollari?

| Domanda | Risposta verificabile | Limite da rendere visibile |
|---|---|---|
| Quanto è stato elaborato? | Input non in cache + output + letture + scritture cache. [Pi normalizza OpenAI](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/ai/src/api/openai-responses-shared.ts#L675-L690). | Non è il contesto occupato, né un numero di token tutti alla stessa tariffa. [Reasoning](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/ai/src/types.ts#L485-L503) è parte dell’output, non un quinto addendo. |
| Quanta cache? | Letture / totale = quota sul traffico osservato. Per la quota sull’ingresso usare letture / (input + letture + scritture), esplicitando il denominatore. Se nullo, «—». | Non è la percentuale di richieste con cache hit e non misura i dollari risparmiati. |
| Quanto è costato? | Oggi: somma dei soli `costUsd` presenti, etichetta «USD riportati da Pi». [Pi 1.12](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/ai/src/types.ts#L505-L518) distingue [catalogo](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/ai/src/models.ts#L1337-L1361) e [importo comunicato da OpenRouter](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/ai/src/utils/openrouter-cost.ts#L29-L55). Flow non preserva il flag. | Non chiamare ogni valore né «stima» né «addebito». Zero riportato resta zero, ma [un modello senza tariffe può ricevere tariffe nulle](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/coding-agent/src/core/provider-composer.ts#L388). Copertura USD ≠ copertura storica ≠ fattura. |
| Quale agente o tool? | [Pi](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/ai/src/types.ts#L672-L683) distingue consumo proprio dell’esecuzione del tool dall’uso del modello chiamante. [Persona](https://github.com/AeonDave/pi-persona/blob/134f3de9a417d6aaafb9a357be355300f604d130/src/tools/delegate-tool.ts#L504-L525) può rendicontare più run in un solo toolResult. | Nessun costo attribuito per vicinanza temporale, nome o modello visibile. [Un fallback](https://github.com/AeonDave/pi-persona/blob/134f3de9a417d6aaafb9a357be355300f604d130/src/engine/fallback.ts#L58-L63) somma due tentativi ma conserva il contesto dell’ultimo. [Le componenti del prezzo del tool](https://github.com/AeonDave/pi-persona/blob/134f3de9a417d6aaafb9a357be355300f604d130/src/ui/usage.ts#L45-L59) possono essere tutte zero con totale positivo. |
| Perché il totale di Pi può differire? | [Pi contabilizza anche voci autonome, riepiloghi e compattazioni](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/coding-agent/src/core/usage-totals.ts#L65-L84). Es.: il [passaggio di consegne di Persona](https://github.com/AeonDave/pi-persona/blob/134f3de9a417d6aaafb9a357be355300f604d130/src/extension/handoff.ts#L173-L177) usa `appendUsage`. | Tali voci da sole non generano un campione nell’attuale osservatore. Altri motivi: collegamento tardivo, scadenza, riavvio, lavoro non rendicontato. Non è possibile quantificare automaticamente la differenza. |

Riscontro statico sui sorgenti Pi **1.12.0** e pi-persona **134f3de9** collegati sopra; nel tipo `Usage` dell’SDK di sviluppo **1.0.0** (`node_modules/@earendil-works/pi-ai/dist/types.d.ts:289–310`) manca `totalFromProvider`. Non estendere quanto visto su un adattatore a tutti i provider.

## 3. Prova di lettura prima del redesign

Caso **sintetico**, non dati reali. Ho passato tre eventi `flow.usage` al parser e alle funzioni esistenti `aggregateUsage` e `usageBySession` (esecuzione Node isolata). Gli osservatori hanno ID distinti. I valori monetari sono input di prova, non prezzi desunti.

| Sessione | Fonte | Input | Output | Cache R | Cache W | USD |
|---|---|---:|---:|---:|---:|---:|
| Atlas | assistant | 5.000 | 2.000 | 80.000 | 3.000 | 0,08 |
| Orion | assistant | 14.000 | 6.000 | 0 | 0 | 0,30 |
| Atlas | toolResult | 2.000 | 1.000 | 6.000 | 1.000 | assente |
| **Osservato** | **3 campioni** | **21.000** | **9.000** | **86.000** | **4.000** | **0,38 · 2/3** |

**Risposta che la schermata deve rendere ovvia:** Atlas genera 100.000 dei 120.000 token (83,3%). Di questi, 86.000 sono letture cache. Orion ha il maggiore importo *riportato* (0,30 USD su 0,38), ma non sappiamo chi sia costato di più: manca l’importo di un risultato tool di Atlas. Sostituendo l’assenza con zero, la somma non cambia, ma la copertura passa da 2/3 a 3/3. Non nasce la certezza che il tool sia gratuito.

### Anomalia riprodotta: il terzo fallimento non è stato riportato

Prova sintetica con `parseTelemetryEvent`, `reduceTelemetry`, `markStale`, `toolStats` e `attentionItems`: sei `tool.started` con ID distinti, cinque `tool.finished` (2 errori, 3 successi), poi due rami dallo stesso stato. Con il solo silenzio dello stream restano 2 errori e 1 in esecuzione. Con `instance.stopped` diventano **3 errori e 0 in esecuzione**, ma gli esiti espliciti sono sempre cinque. La ragione di stop del test era generica, senza prova del fallimento del sesto tool.

Il [reducer](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/src/reducer.ts#L548-L568) converte `running` in `failed` alla chiusura. [toolStats](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/web/src/presentation.ts#L115-L122) conta quello stato; [il centro segnali](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/src/attention.ts#L91-L109) considera invece gli eventi `tool.finished`. Il test non ha prodotto un terzo errore nello storico degli episodi. È una discrepanza concreta, non una stima del suo impatto su sessioni reali.

## 4. Proposte in ordine di utilità

| Priorità | Cambiamento | Criterio di accettazione |
|---|---|---|
| **P0.0** | Separare «chiuso senza esito» da «fallito» in reducer e viste. Verificare anche la semantica dei test esistenti prima del cambio. | Nel caso sopra, dopo lo stop: 2 falliti, 3 riusciti, 1 senza esito. Stesso risultato in Live e Review allo stesso punto. L’assenza di heartbeat non cambia lo stato registrato. |
| **P0.1** | Riepilogo Usage: workspace e filtro, Live/Review, token osservati, USD riportati con N/M e stato «parziale». Separare avvisi sulla finestra dagli importi assenti. | Quattro stati: nessun campione, nessun importo, alcuni importi, tutti i campioni con importo. Zero visibile, frazioni anche sulle righe e senza hover. Se il registro è pieno dire «limite raggiunto», non dichiarare perdite certe. |
| **P0.2** | Un’unica tabella, di default **per sessione**, con selettore **per fonte**. Ordina per token, USD riportati o campioni con importo mancante. Barra, numero e quota; dettaglio espandibile anche se non c’è un nodo Persona. | Atlas primo per token, Orion primo solo per USD riportati. Assenti distinti dagli zeri, quote USD solo se la somma nota è positiva. Le due letture si riconciliano e non vengono sommate. Preservare i campioni oltre le prime 30 righe. |
| **P0.3** | Spiegazione «Come si legge»: quattro categorie della barra esistente; separare il contesto della **singola** sessione dal cumulato. Dal segnale di pressione portare in Usage valore, soglia e stream. | 92% resta 92% anche senza uso registrato. Nessuna percentuale di contesto globale, costo per componente, hit rate o risparmio inventato. |
| **P0.4** | Nei problemi esistenti mostrare evidenza → passo di verifica → ritorno. Esempio: «2 errori di read nello stesso run. Confronta le chiamate». Conservare filtri e posizione alla riapertura. | 1 errore rimane nello storico, 2 dello stesso tool e proprietario diventano un episodio. Un successo del gruppo lo ritira, un altro proprietario non lo risolve. Confermare lettura resta locale. Segnale perso ≠ agente fallito. |
| **P1.1** | In Usage una sola serie con metrica selezionabile: token, letture cache, USD. Per campione in ordine registrato, con eventuali gruppi di dimensione dichiarata. Aprire il dettaglio e, se possibile, la posizione di Review. | Niente interpolazione sui prezzi mancanti. Selezionare per identità dell’evento, non indice instabile. Fuori dalle 120 posizioni offrire il dettaglio, non un salto errato. In Review non appaiono eventi futuri. |
| **P1.2** | Strumenti in Trace: esiti noti, fallimenti, in corso e durata osservata, con filtro per proprietario e collegamento alle righe. | 2 falliti, 3 riusciti, 1 in esecuzione → 2/5 sugli esiti, non 2/6. Usare gli esiti espliciti `tool.finished` per identità di chiamata; interruzioni ed esiti ignoti a parte. Durata solo su misure presenti, con N; niente falso tempo totale per lavori paralleli. |
| **P1.3** | Etichette distinte per collegamento del browser, sessioni collegate globali, stream del workspace, qualità del registro e stato dei worker. Suggerimento esplicito quando non ci sono dati. | La vista può mostrare contemporaneamente browser connesso, una sessione chiusa nello storico e nessun dato recente su un produttore, senza contraddirsi. Altri workspace: solo conteggi autorizzati. |
| **P2.1** | Estensione opzionale dell’osservatore: provenienza dell’importo e modello della risposta per assistant, eventuale reasoning come sottoinsieme. Categoria esplicita per costo aggregato di tool senza attribuzione. | Preservare la lettura v1 per gli eventi comuni e i campioni `flow.usage` v2 precedenti. Nessun `flow.usage` v1. Mai dedurre la provenienza da importo o nome modello. Per il dato storico o aggregato senza prova usare «origine non disponibile». Verificare su Pi 1.0 e host qualificato. |
| **P2.2** | Solo con contratto del produttore: uso per run/tentativo, relazione padre-figlio e voce di rendicontazione univoca. Valutare a parte le voci extra di Pi, senza aprire file conversazionali. | Figlio da 0,20 già incluso in ricevuta padre da 0,50 → totale 0,50, non 0,70. Ripetizione, fallback, consegna tardiva e record assente non cambiano la verità osservata. In dubbio niente totale combinato. |

Non aggiungerei tab di primo livello. Su schermo piccolo: importo e copertura sempre in vista, barre accompagnate dai valori, righe espandibili via tastiera e tocco, niente grafici accessibili solo per colore o puntatore. Nella mappa non inserire una seconda dashboard: riusare i piccoli riepiloghi e un link contestuale a Usage con ambito esplicito.

## 5. Architettura minima proposta, non una riscrittura

Mantenere servizio locale, SSE, finestra, reducer (con la correzione puntuale P0.0), viste esistenti e regole d’attenzione. Per P0 nessuna modifica al protocollo. Estrarre una funzione per volta con equivalenza coperta prima di spostare il comportamento. Nessun sistema di plugin, database, secondo store o servizio di prezzi.

| Responsabilità | Confine proposto | Regola |
|---|---|---|
| Raccolta e validazione | `src/usage.ts`, `shared/protocol.ts` | Restano i confini Pi → payload ammesso. In P2 solo campi opzionali minimi, validati su entrambi i lati. Non serializzare `message`, `details`, note o argomenti. |
| Selezione | `web/src/usage/select.ts` da `observations.ts` | Seleziona una volta da `timeline.graph`, preserva l’ambito di `App.tsx:74–85`. Conserva chiave evento, ordine e payload validato per il dettaglio. Nessun join per nome. |
| Calcolo | `web/src/usage/report.ts` | Unica fonte di somme, raggruppamenti e coperture per pagina, chip e inspector; funzioni pure, nessuna formattazione. Traccia la quota di campioni con USD separatamente dai limiti del registro. |
| Presentazione | `web/src/usage/format.ts`, `Usage.tsx` e solo quando serve `usage/UsageRows.tsx` | Un solo formato per zero, ignoto, parziale e microimporti. React gestisce soltanto selezione, ordinamento e apertura. Nessun ricalcolo divergente nel JSX. |
| Diagnosi e navigazione | `src/attention.ts`, `web/src/Attention.tsx`, `App.tsx`, `Activity.tsx` | Una sola regola per l’episodio backend/browser. La UI presenta prove e naviga per chiavi esatte. Solo in P1 estrarre la serie da `usage/series.ts` se necessaria. |

Interfacce di progetto indicative, non un nuovo formato di rete:

```ts
type UsagePoint = Readonly<{
  key: string;          // identità composta: producerId, sessionId osservatore, seq, id
  order: number;        // posizione nel prefisso, non tempo di esecuzione
  sample: UsageObservation;
}>;
type Money =
  | { kind: "empty" }
  | { kind: "missing"; samples: number }
  | { kind: "reported"; usd: number; withUsd: number; samples: number };
type WindowEvidence = Readonly<{ atLimit: boolean; hasKnownGaps: boolean }>;
// selectUsage(graph, scope) → readonly UsagePoint[]
// buildUsageReport(points, groupBy) → totali e righe con Money dalla stessa selezione
// presentMoney(money) → importo, copertura e testo accessibile
```

Per `reported`, **parziale** equivale a `withUsd < samples`, non a una percentuale stimata della fattura. Derivare `atLimit` in `useTimelineView` da `log.length >= MAX_EVENTS`, usando il registro congelato in Review, non il prefisso. Derivare le lacune dal grafo al cursore: l’attuale `incomplete` aggrega i due casi ed è falso in Live. I buchi vanno etichettati con l’ambito effettivo (registro o stream); non attribuire un buco di un produttore a un altro. Non mostrare «completo» solo perché mancano indicatori di perdita. Il workspace delimita le chiavi e azzera la selezione al cambio. Mantenere separati dominio di uso, salute della connessione e stato di un worker.

### Prove prima di approvare il codice

1. **Numeri:** il caso Atlas/Orion, costo assente/zero/molto piccolo, denominatore nullo, ordinamento e somme invarianti tra sessione e fonte. Nessuna attribuzione a producer omonimo. Campioni standalone visibili senza filtro.
2. **Tempo e identità:** due observer per la stessa sessione, riconnessione, ripetizioni, salti di sequenza, eventi che escono dalla finestra e Review congelata. Nessun salto verso un’altra riga. Nessun filtro implicito all’ingresso, tutti gli stream attivi visibili, Pi senza produttore nel conteggio e, se invia campioni, in Usage non filtrato. Isolamento workspace.
3. **Problemi:** esiti ignoti, attesa esplicita, pressione al 90%, chiamate ripetute e rientro. Nessun invio al terminale. Nessuna lettura di contenuti; campi estranei scartati al parser.
4. **Esperienza:** chiedere a chi prova Flow «Chi ha usato più token? Chi ha più USD osservati? Posso sapere il costo finale? Dove verifico il problema?». Obiettivo proposto: risposta a colpo d’occhio o con una apertura; verificare senza tooltip, a 360 px, con tastiera, contrasto e movimento ridotto.
5. **Stabilità:** confronto a parità di fixture sul limite di 5.000 eventi, nessun loop inattivo, nessuna scansione di tutto il registro per ogni riga. Prima del rilascio eseguire i [controlli del progetto](https://github.com/AeonDave/pi-persona-flow/blob/83e0bd05259f7891a7e3c2ac816e8097ff435811/AGENTS.md#done) inclusi host reale, dashboard compilata e archivio npm.

**Rinviati:** heatmap annuale, trend mensili, previsioni, budget e quote senza basi comparabili; scansione delle sessioni storiche; lettura di prompt, file o richieste; controllo degli agenti dal browser; decisioni automatiche sui modelli. Un eventuale storico locale di soli aggregati richiede una decisione separata su consenso, conservazione, deduplica e cancellazione.

I riferimenti visivi e le due prove sintetiche non sostituiscono la qualifica di rilascio. Le valutazioni di facilità d’uso sono ipotesi da provare con utenti.
