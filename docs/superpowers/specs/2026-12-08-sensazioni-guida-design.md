# Sensazioni di guida — design

Data: 2026-12-08. Fonte dei rimedi: `D:\SimRacing\Guida assetto.xlsx` (fogli `Oversteer`, `Understeer`).

## Intento

Il pilota sente in macchina un problema preciso, per esempio "sovrasterzo in uscita dalle curve lente", e vuole subito un consiglio di setup su quel problema. La scaletta setup e il quadro assetto continuano a fare il loro lavoro: lavorano sulla telemetria e propongono una modifica alla volta, in un ordine fisso. Il consulto **affianca** la scaletta e non la sostituisce. Incrocia tre fonti:

1. il sintomo dichiarato dal pilota;
2. i rimedi della tabella Excel, in ordine di priorità;
3. la telemetria della sessione e lo stato della scaletta e del quadro assetto.

## Obiettivi

- Un pulsante "Sensazioni di guida" accanto a "Esegui analisi" in `AnalysisHeader`.
- Una finestra con tre scelte obbligatorie:
  - sintomo: sottosterzo / sovrasterzo;
  - fase: ingresso / centro curva / uscita;
  - tipo di curva: lenta / veloce.
- Una sola modifica di setup proposta, con la direzione (aumentare o diminuire). Il testo è in tono da ingegnere, sempre con i numeri, nella lingua scelta.
- La risposta è salvata come **commento dell'ultima analisi** della sessione (`comments_json`, stesso meccanismo di `commentAnalysis`). Resta nello storico, va nel PDF e il coach vocale la riceve con il contesto.

## Non obiettivi

- Nessun comando vocale per il consulto.
- Nessuna modifica a scaletta, quadro assetto, livello 1, livello 2 o avviso "stint pronto".
- Nessun nuovo contatore di telemetria. Il sottosterzo in uscita non è misurato (`ladder-counters.ts` conta solo il sovrasterzo in uscita): per quella cella la telemetria è "non misurata".
- Nessuna lettura dell'Excel a runtime: la tabella viene trascritta una volta in TypeScript.

## Anti-obiettivi (fallimento anche se funziona)

- Proporre più di una modifica.
- Proporre una leva nella direzione **opposta** a quella che chiede la correzione di base corrente (es. scaletta: "ripartitore più dietro", consulto: "ripartitore più avanti").
- Nominare la procedura nel testo (scaletta, passo N, Frezza, quadro…: lista `analysis.forbidden`). Si nomina la regolazione.
- Inventare un parametro che il setup caricato non ha, o una leva già a fine scala.
- Rifiutare il consiglio solo perché la telemetria non conferma il sintomo.

## Approcci considerati

| Approccio | Cosa comporta | Esito |
| --- | --- | --- |
| A. La sensazione ha la precedenza sulla scaletta | Il sintomo sostituisce il passo corrente. Rischia di curare l'effetto e non la causa (differenziale al posto di un ripartitore sbagliato). Porta a indicazioni contraddittorie al successivo "Esegui analisi". Tocca `synthesis-output.ts`, l'avviso vocale e il livello 2. | Scartato |
| **B. Consulto affiancato con regola di priorità** | Una funzione nuova e una chiamata a Claude. La scaletta resta intatta. Il rischio di due consigli diversi è ridotto dalla regola di priorità. | **Scelto dall'utente** |
| Variante: risposta solo in una finestra, non salvata | Più semplice, ma la risposta si perde e il coach vocale non la vede. | Scartata dall'utente a favore del commento |

## Regola di priorità (decisa con l'utente)

Data la cella Excel `(sintomo, fase, tipo curva)` con i suoi rimedi in ordine:

1. Si scartano i rimedi la cui leva **non esiste** nel setup caricato (ultimo segmento di setup della sessione). Senza un setup caricato non si scarta nulla, come fa la scaletta. Su AMS2 una leva conta come assente solo se il setup contiene almeno un parametro della sua pagina Vision (come `AMS2_LEVER_PAGES`): le schermate possono saltare una pagina.
2. Su R3E si scartano i rimedi la cui leva è **già a fine scala** nella direzione chiesta (`blockedAtLimit`, già esportata da `setup-ladder.ts`).
3. Su R3E con **Fixed Setup** sono ammessi solo il ripartitore e la pressione freni. Con **Leaderboard** si scartano le leve delle gomme (campanatura), che la scaletta non giudica.
4. Se un rimedio rimasto agisce sulla leva della **correzione di base corrente** (passo corrente della scaletta; a scaletta completa, area corrente del quadro assetto):
   - stessa direzione: si propone quello;
   - **direzione opposta** (decisione dell'utente): si propone la **correzione di base nella sua direzione**. Il testo spiega che i dati vedono un problema concreto su quella leva, che va sistemato prima, e che il sintomo va rivalutato dopo.
5. Altrimenti si propone il **primo** rimedio rimasto, in ordine Excel. I rimedi che agiscono su una leva già giudicata `ok`, o su un passo o un'area già superati, vanno **in fondo alla lista** (decisione dell'utente): si usano solo se non rimane altro. Il testo aggiunge una riga sulla correzione di base ancora da fare, se ce n'è una, nominando la regolazione e non la procedura.
6. Se non rimane nessun rimedio, nessuna chiamata a Claude: la risposta è un testo da locale che elenca le leve della cella assenti o a fine scala.

La scelta della leva e della direzione è fatta **in TypeScript**, in modo deterministico. Claude scrive solo il testo (vedi "Testo della risposta"). È lo stesso principio di `session-stats.ts`: il giudizio non sta nel prompt.

## Incrocio con la telemetria

Sui giri giudicati dell'ultimo segmento di setup (`judgedLapsOfLastSegment`) si sommano i contatori di `ladder-counters.ts` che corrispondono alla cella:

| Fase | Sottosterzo | Sovrasterzo |
| --- | --- | --- |
| Ingresso | `cornersEntryUnder / cornersEntry` | `cornersEntryOver / cornersEntry` |
| Centro, lenta | `cornersSlowUnder / cornersSlow` | `cornersSlowOver / cornersSlow` |
| Centro, veloce | `cornersFastUnder / cornersFast` | `cornersFastOver / cornersFast` |
| Uscita | non misurato | `cornersExitOver / cornersExit` |

Il risultato è "X curve su Y". Il dato serve a confermare o meno il sintomo, **non** cambia la leva scelta: se la telemetria non conferma, il consiglio si dà lo stesso e il testo lo dichiara. Un contatore assente (registrazioni vecchie, niente `gLat`) è "non disponibile", mai zero.

## Testo della risposta

Una chiamata a Claude con il modello base (`anthropicModel`), non in streaming, breve. Riceve, in inglese come gli altri prompt:

- il sintomo dichiarato;
- la leva e la direzione scelte in TS, con il valore attuale del parametro nel setup;
- il conteggio della telemetria;
- la correzione di base ancora da fare (se presente e diversa dalla leva scelta).

L'entità della modifica dipende dal tipo di valore della leva (indicazione dell'utente: un click di sospensione pesa molto più di un punto percentuale di ripartitore):

- **leva a click o a passi** (molle, ammortizzatori, barre, ali, convergenza, altezze, livello TC…): **un click / un passo**;
- **leva in percentuale** (valore con unità `%` nel setup caricato: ripartitore, bloccaggio differenziale, condotti freni su AMS2…): **solo la direzione**, senza entità ("sposta il ripartitore verso l'anteriore"). Fa eccezione la correzione di base (regola 4): se la scaletta ha già dimensionato la correzione, come fa per il ripartitore in punti, si usa la sua cifra;
- **senza setup caricato** non si conosce l'unità: solo la direzione.

Claude non inventa cifre di regolazione: i numeri del testo sono i conteggi della telemetria e il valore attuale del parametro. Il testo nomina il setup su cui si basa il consulto, così il commento resta comprensibile anche sotto un'analisi fatta con un setup precedente (nessun blocco se l'analisi è superata).

Scrive 2-4 frasi nella lingua scelta, attraverso l'"Output language" block di `output-language.ts`. Il costo va registrato come per i commenti.

Il commento salvato ha:

- `comment`: il sintomo reso dal locale (es. "Sensazione: sovrasterzo in uscita, curve lente");
- `response`: il testo di Claude, passato da `decodeAlertCodes` come gli altri punti di scrittura.

## Interfaccia

- Pulsante accanto a "Esegui analisi". È disattivo senza un'analisi nella sessione, con un `title` che spiega il motivo. È disattivo anche mentre un'analisi o un consulto è in corso.
- La finestra (modale Bootstrap, tema scuro) ha tre gruppi di radio e un pulsante "Chiedi" disattivo finché manca una scelta. Durante la chiamata mostra uno spinner. Alla fine si chiude e il commento compare nell'elenco dei commenti dell'ultima analisi, come oggi dopo `commentAnalysis`.
- Tutti i testi nei cinque locale (`de/en/es/fr/it`), con parità controllata da `locales.selfcheck.ts`.

## Vincoli

- Le tre simulazioni (R3E, ACE, AMS2) passano dallo stesso percorso. Le leve si riconoscono con espressioni regolari sui nomi inglesi dei parametri, come `LEVERS` in `setup-ladder.ts`. Su AMS2 i nomi delle leve non canoniche (ali, barre, convergenza, altezze) arrivano liberi da Claude Vision.
- I rimedi condizionati alla trazione ("(RWD)", "(FWD)") valgono solo quando la trazione è nota (AMS2: tabella `findAms2Car`). Se non è nota, il rimedio si scarta.
- Funzione pura con self-check assert-based (`*.selfcheck.ts`), come le altre del coach.
- Gate prima del commit: `typecheck`, `lint`, `format:check`, `selfcheck`, `fallow:check`.

## Cosa resta a chi implementa

- La mappa tra rimedio Excel e leva (espressione regolare sul nome del parametro) e, su R3E, i `moves` per `blockedAtLimit`. Da verificare prima: il codice dice che la percentuale di bloccaggio del differenziale R3E e le rampe AMS2 non hanno "una sola direzione". Se "aumentare il bloccaggio" non si traduce in modo sicuro in una direzione del parametro, quel rimedio non riceve `moves` e non entra nel controllo di fine scala.
- Come ricavare la direzione della correzione di base, per applicare la regola 4.

## Scelte fatte da chi ha scritto il design (da verificare in lettura)

- Senza setup caricato non si filtra nulla; pagina AMS2 mancante ≠ leva assente (regola 1).
- Fixed Setup: solo ripartitore e pressione freni; Leaderboard: niente leve delle gomme (regola 3).
- Entità della modifica: un click per le leve a passi, solo la direzione per le percentuali (o la cifra della scaletta, se la proposta è la correzione di base), nessuna cifra inventata.
- Nessun blocco se l'ultima analisi è stata fatta con un setup precedente: il testo nomina il setup.
- Rimedi condizionati alla trazione scartati quando la trazione non è nota.
- Sottosterzo in uscita: telemetria "non misurata", nessun nuovo contatore.
- La forma del canale IPC (nuovo handle o estensione di `session:commentAnalysis`) e il metodo del motore (`createSessionCoachEngine`).
- Nome e posizione dei file nuovi.

## Aggiornamento 2026-12-09 — confronto con altre guide

Confronto con la "Sim Racing Setup Guide" di Chris Haye (12 video e PDF "Setup Crib Sheet") e con la guida Trinacria Sim Racing, che ne deriva. Tre modifiche alla tabella trascritta dall'Excel, decise dall'utente:

- **Differenziale in trazione e precarico, uscita e centro curva:** direzione invertita rispetto all'Excel. Più bloccaggio = sovrasterzo in trazione (video 09; caso studio del video 12: bloccaggio in trazione dal 60 al 50 % contro il sovrasterzo in trazione). È anche la direzione del passo differenziale della scaletta, che prima il consulto contraddiceva quando quel passo non era corrente. Il bloccaggio in rilascio mantiene la direzione dell'Excel.
- **Barre antirollio:** anteriore aggiunta in fondo alle celle "ingresso", posteriore in fondo alle celle "uscita" (video 04: la barra anteriore agisce in inserimento, la posteriore da metà curva all'uscita).
- **Controllo di trazione:** spostato in fondo alle celle "uscita": è un aiuto alla guida, da usare dopo le regolazioni di assetto (video 12).

Due aggiunte al prompt: la frase finale su come verificare la modifica (cambiare solo quella, 3 giri con lo stesso carburante, poi riferire di nuovo la sensazione) e, quando la telemetria non conferma il sintomo, un accenno alla possibile causa di guida (troppo sterzo in inserimento, scalata anticipata o frenata in curva, gas troppo presto o rilascio in uscita).

Non integrati: le pressioni come leva di bilanciamento (le giudica la scaletta sulle temperature) e il rake (il quadro assetto segue Frezza: più rake contro il sottosterzo in inserimento; Chris Haye lo descrive come carico spostato al posteriore).
