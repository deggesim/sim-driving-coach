# Frenata trattenuta → pressione freni (design breve)

## Perché

Sessione R3E 84 (Cupra Leon, Brands Hatch, 2026-12-14): l'anteriore si bloccava a
Druids con il pedale al 100% (giri 2-3, gomme ancora fredde). Il pilota ha
reagito frenando meno (91-96% nei giri giudicati 5, 8, 9) e i bloccaggi sono
spariti. La scaletta giudica solo i giri a gomme assestate, quindi ha detto
"bilanciamento ok, bloccaggi 0%": il problema c'era, ma lo stava compensando il
piede. Rimedio corretto (guida Frezza, "forza frenante"): pressione freni più
bassa, così il 100% di pedale sta appena sotto il bloccaggio. Il pilota l'ha
fatto d'istinto nel setup v2 (pressione 95%).

## Obiettivi

- Il passo 2 (bilanciamento freni) riconosce la frenata trattenuta e propone
  "pressione freni giù" come correzione di setup.
- Il modello e la voce chiamano la correzione per nome (pressione freni), non
  "bilanciamento".

## Non obiettivi

- Nessun avviso in tempo reale (opzione B, scartata per ora).
- Nessun conteggio della ruota interna bloccata (opzione A, scartata per ora).
- Nessun canale o colonna nuovi.

## Anti-obiettivi

- Falsi allarmi su piste dove frenare all'80-90% è normale (sessione 82).
- Falsi allarmi su chi frena meno e decelera meno (sessione 78, zona 43:
  85% di pedale, 1,40 g contro 1,70 g).

## Approcci considerati

- **C1, correzione di setup (scelto dal pilota).** Il passo 2 diventa "da
  correggere" con mossa `Brake Pressure` giù.
- C2, verifica prima della correzione: il passo chiede di frenare a fondo per 2
  giri e corregge solo se il bloccaggio si ripresenta. Più prudente, ma costa
  una sessione in più.
- Regola per giro (quota di frenate al 100%): scartata, scatta sulla sessione 82.

## Regola (C1)

Si valuta nel ramo senza ABS del passo 2 (`absHard === 0`), **solo quando i giri
giudicati sono puliti** (nessuna correzione di bilanciamento o di pressione già
proposta dai bloccaggi): un bloccaggio a gomme calde continua a valere come oggi.

Un **punto di frenata** è una sequenza di zone consecutive con `maxBrakePct` >
0,3. Il picco di pedale è il massimo di `maxBrakePct`, la decelerazione il
massimo di `maxGLon`, i bloccaggi la somma di `lockFramesFront`. Lo stesso punto
su giri diversi si riconosce dalla zona d'inizio, con ±1 zona di tolleranza.

Scatta se c'è almeno un punto per cui, nell'ultimo segmento di setup:

1. in almeno un giro **non giudicato** l'anteriore si è bloccato
   (`lockFramesFront` > 0) con il pedale ≥ 95%;
2. nei giri giudicati (almeno 2 con quel punto) non c'è nessun bloccaggio
   anteriore e il pedale medio è ≤ 95% (almeno 5 punti sotto il pieno);
3. la decelerazione media dei giri giudicati è almeno il 90% di quella dei
   giri con bloccaggio.

Motivo (inglese, come gli altri dati della scaletta), con le cifre del punto più
evidente: `front locked at full pedal before the tyres settled (@600m); on the
judged laps the pedal stops at 94 % with the same deceleration (1.62 g vs
1.69 g) → reduce the brake pressure, then redo the bias`. Mossa
`[{ param: "Brake Pressure", dir: "down" }]`: su R3E il fondo scala la trasforma
in `ok` "già a fondo scala", come oggi. Con Setup fisso vale (la pressione freni
è regolabile).

Prova sui dati registrati (script usa-e-getta): scatta solo sulla sessione 84 a
Druids; nessuno scatto sulle altre 15 sessioni senza ABS (R3E e AMS2).

## Etichetta della correzione

Oggi l'etichetta del passo 2 è sempre "brake bias", anche quando la correzione
(già esistente per i bloccaggi su entrambi gli assi) è sulla pressione: il
modello riceve "brake bias" come unica regolazione permessa e la voce dice
"bilanciamento freni". Quando la mossa è `Brake Pressure`, l'etichetta del passo
diventa "brake pressure" e la frase "stint pronto" usa una nuova chiave
`coach.step.brakePressure` ("pressione freni" e traduzioni nelle 5 lingue). Il
numero del passo, l'ordine della scaletta e la leva di "Sensazioni di guida"
(bilanciamento) non cambiano.

## Conseguenze note

- Usa come prova i giri a gomme fredde, contro la regola generale della
  scaletta: il motivo lo dichiara ("before the tyres settled").
- Soglie (95%, 5 punti, 90%) tarate su una sola sessione: costanti con nome in
  cima a `setup-ladder.ts`, da rivedere con nuove sessioni.
- Le registrazioni vecchie hanno già tutti i campi: la regola vale anche lì.

## Da decidere a chi implementa

- Come estrarre i punti di frenata (funzione pura in `setup-ladder.ts`).
- Self-check in `setup-ladder.selfcheck.ts`: caso che scatta (sessione 84
  semplificata), caso con decelerazione calata (sessione 78), caso con
  bloccaggio a gomme calde (resta la regola di oggi), caso con ABS (non scatta);
  più l'etichetta "brake pressure" in `synthesis-output` e nella frase vocale.
