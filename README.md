# Orienteering Anywhere

Gioco di orienteering nel browser, su mappe reali.

1. Scegli un punto del **Veneto** sulla mappa e un raggio (300 m – 2 km).
2. Il gioco scarica da **OpenStreetMap** il tipo di suolo (bosco, boscaglia, prati, campi, acque, strade,
   sentieri, edifici, pareti rocciose) e l'**altimetria** reale, e costruisce il mondo 3D.
3. Vieni **paracadutato** nell'area: durante la caduta, e solo allora, vedi la mappa dall'alto e la
   **lanterna** da raggiungere, segnata in rosso. Puoi guidare un po' il paracadute. In alternativa, nella
   modalità **risveglio**, apri gli occhi già a terra in un punto a caso, senza nessuna vista dall'alto.
4. A terra hai la vista di una persona, con una bussola e una **mappa da orienteering** (stile ISOM: bosco
   bianco, prati gialli, boscaglia verde, curve di livello) con la lanterna cerchiata in viola. Sulla mappa
   la tua posizione **non** è segnata: devi capire dove sei da bussola e terreno. Trova la lanterna!

La carta usa i colori ufficiali della specifica **ISOM 2017-2** della IOF (nero, marrone PMS 471, giallo
PMS 136, blu PMS 299, verde PMS 361, viola) con le retinature previste: terreno aperto giallo pieno,
incolto giallo 50%, coltivato giallo con punti neri, frutteto con punti verdi, aree pavimentate e strade
marrone 50%, edifici grigio scuro col contorno nero, acqua blu con la riva nera. Il bosco ha le tre
gradazioni di verde della percorribilità: **bianco** si corre, **verde 20%** corsa lenta, **verde 50%** si
cammina, **verde 100%** impenetrabile (si passa a fatica). Le macchie verdi sulla carta corrispondono a
sottobosco più fitto nel mondo 3D e rallentano davvero. Restano fuori standard i simboli della chiesa e
della cima, i segnaposto e la scala, che si adatta allo schermo invece di essere 1:10.000 o 1:15.000.

Bosco, boscaglia, paludi e salite rallentano, strade e sentieri sono veloci. Fiumi, torrenti e fossi
scorrono incassati sotto il piano campagna (circa 2,4 m i fiumi e i canali, 1,5 m torrenti e fossi), tra
sponde in pendio, e si attraversano solo sui ponti, che restano al piano con parapetti in cemento sulle
strade e ringhiere di legno su carrarecce e sentieri, o nei guadi, scendendo nell'alveo. Edifici, pareti
rocciose e tronchi degli alberi non si attraversano. Strade, carrarecce e sentieri corrono in piano di
traverso anche sui pendii: il versante è tagliato a monte e riportato a valle, con una scarpata ai lati.

**Campi coltivati:** ogni appezzamento ha la sua coltura, con il colore e i filari visti dall'alto e le
piante in 3D a terra, nelle proporzioni tipiche della pianura veneta: mais (il più diffuso, alto 2,6 m: da
fuori è un muro verde che chiude la vista e dentro si avanza a fatica, a metà velocità), soia (cespugli di
75 cm), frumento maturo (90 cm, dorato), erba medica, terra arata e stoppie. Sui bordi dei campi corre una
capezzagna erbosa, dove si cammina liberi.

**Stamina:** la corsa consuma fiato (poco in discesa, molto in salita; in piano circa 4 minuti di corsa
continua, al 20% di pendenza poco più di uno), mentre camminando o stando fermi si recupera. In discesa si
cammina più veloci che in salita. Se la stamina si esaurisce il personaggio si ferma ansimante finché non ha
recuperato il 30%. Con la mappa aperta si cammina soltanto. Sopra la barra della stamina c'è sempre la
velocità, a piedi o sul mezzo.

**Prima o terza persona:** V (tastiera), R3 (joypad) o il pulsante «Visuale» su touch passano dagli occhi
del giocatore alla camera alle sue spalle, che mostra l'orientista (maglia arancione e bussola al polso)
mentre cammina, corre, salta o pedala. La camera si avvicina se un pendio o una casa si mettono in mezzo;
arrampicati, negli edifici e col binocolo si torna in prima persona. La scelta resta per le partite dopo.

**Punti panoramici:** alcuni alberi grandi, ben riconoscibili (latifoglie con grossi rami aperti e corteccia
chiara, vecchie conifere dal tronco nudo con palchi di rami secchi), hanno dei pioli di legno: ci si arrampica fino in
cima per vedere sopra il bosco. Negli edifici di due o più piani si può entrare, salire di piano e
affacciarsi alle finestre di ogni lato per capire dove ci si trova. Arrampicarsi e fare le scale costa stamina.

**Binocolo:** ingrandisce 8 volte e mostra il rilevamento in gradi della direzione osservata, utile per
riconoscere da lontano case, radure e colline da confrontare con la mappa. Mentre lo si usa si sta fermi;
funziona anche dalla cima degli alberi e dalle finestre.

**Segnaposto e zoom della mappa:** punta col mirino una casa o un albero (anche col binocolo, dalla cima di un albero
o da una finestra) e premi Q / RB / «Segna»: sopra compare un palo con bandierina e un numero visibile da
lontano; per toglierlo ripeti sullo stesso oggetto o punta direttamente il palo o il numero. La mappa si
apre come un foglio con la legenda; ingrandendola (rotella, pizzico con due dita, pulsanti + e −, tasti + / −
o croce del joypad, fino a 6×) la carta si avvicina agli occhi fino a riempire lo schermo, come quando la
si guarda da vicino, e la si sposta trascinandola o con la levetta destra. Con un clic o un tocco su una casa o su un
albero scalabile (i cerchi verdi) metti un segnaposto con una lettera, e cliccando di nuovo la casa o il
segnaposto stesso lo togli. I segnaposto della mappa e quelli del mondo sono indipendenti: la
mappa continua a non mostrare dove sei.

**Punti di riferimento:** da OpenStreetMap il gioco riconosce chiese (con croce e rosone in facciata),
campanili, capitelli, croci, cime con la croce di vetta, torri dell'acqua, antenne, torri, ciminiere e
monumenti, e dà a ognuno una forma ben riconoscibile. Le chiese abbastanza grandi senza un campanile in OSM
ne ricevono uno accanto, come d'uso in Veneto. Puntandoli col mirino o col binocolo (se non sono nascosti da
colline o alberi) compare il loro nome, es. «Campanile di San Martino»; sulla mappa sono segnati con un
simbolo (croce bianca sulle chiese, cerchio con punto per campanili e torri, × per capitelli, croci e
monumenti, cerchietto per le cime). Ci si può mettere sopra un segnaposto con Q / RB.

**Bici e monopattini:** sulle strade si trovano bici e monopattini parcheggiati, liberi da usare: avvicinati
e premi E / X / «Sali». Si va solo sulle strade asfaltate (non su sentieri, carrarecce o prati): al bordo il
mezzo si ferma. In bici si va a ~23 km/h (più sprintando), si scende veloci ma in salita si fatica e si
consuma stamina; il monopattino è elettrico, va a ~22 km/h costanti e non stanca. Per scendere premi di
nuovo E / X / «Scendi»: il mezzo resta lì dove l'hai lasciato.

**Meteo:** a ogni partita il tempo cambia (sereno, poco nuvoloso, variabile, nuvoloso) con un vento di
direzione e forza casuali. Le nuvole attraversano il cielo e le loro ombre scorrono su colline, boschi e
case; quando una nuvola copre il sole sopra di te la luce cala e il cielo si fa più grigio. Il meteo
della partita è indicato all'atterraggio.

**Grafica:** gli alberi (querce, frassini, pioppi, pini, abeti, alberi da frutto, cespugli) sono generati
proceduralmente con [ez-tree](https://github.com/dgreenheck/ez-tree): rami veri, corteccia con rilievo,
foglie a ciuffi che ondeggiano col vento. Vicino al giocatore hanno tutti i rametti, a media distanza sono
alleggeriti e da lontano diventano sagome disegnate dagli stessi modelli. Il sole proietta ombre attorno al
giocatore (alberi, case, ponti), l'occlusione ambientale ([N8AO](https://github.com/N8python/n8ao)) scurisce
gli angoli e la base di tronchi e muri, e la resa finale ([postprocessing](https://github.com/pmndrs/postprocessing))
aggiunge antialiasing SMAA, mappatura dei toni e una lieve vignettatura. Il cielo sfuma dall'azzurro dello
zenit alla foschia dell'orizzonte. Da vicino il suolo ha la sua grana (fili d'erba, foglie secche, ghiaia,
asfalto, zolle), i prati sono pieni di ciuffi d'erba del colore del terreno con fiori sparsi, nei boschi ci
sono felci, sassi e tronchi caduti. Nel menu si sceglie la qualità: **alta**, **media** (senza occlusione)
o **leggera** (ombre solo nei dintorni, per telefoni e PC poco potenti; è quella di base su telefoni e tablet).

**Edifici:** l'aspetto viene dai tag OSM (tipo di edificio, piani, materiale dei muri e del tetto, colori,
forma del tetto) e, dove mancano, dalle case tipiche del Veneto. Case intonacate con scuri verdi o di legno
o con gli avvolgibili, zoccolo alla base, linda larga con il cornicione, coppi con i colmi e comignoli col
cappello, poggiolo con la ringhiera sopra l'ingresso; palazzine con i balconi; case di mattoni o di pietra;
barchesse e fienili con gli archi; capannoni in pannelli di cemento o in lamiera; chiese con il portale.
Ogni muro ha un numero intero di finestre (nessuna resta tagliata negli spigoli) e la porta sta tra due finestre.
Le case a L, a T, a U o a croce hanno il tetto a falde: corpo principale e ali con i colmi perpendicolari
che si incontrano negli impluvi (i tetti piatti restano alle piante irregolari e ai condomini moderni). Sui
pendii dolci il terreno sotto la casa viene spianato; su quelli ripidi la casa poggia su un basamento in
pietra che scende a valle, e il terreno non copre mai porte e finestre del piano terra.

**Strade:** quelle asfaltate (dai tag OSM `surface`, `tracktype` o, se mancano, dal tipo di strada) hanno una
carreggiata vera che segue il terreno: asfalto con la grana, i rappezzi, le crepe e le fasce lucide del
passaggio delle ruote, bordi sbrecciati sulla banchina di ghiaino e segnaletica bianca (corsie in
autostrada, mezzeria tratteggiata e margini su statali e provinciali, solo margini sulle comunali); le
strade pedonali e i selciati sono in porfido. Le strade bianche restano di ghiaino.

**Terreno:** attorno al giocatore crescono fili d'erba veri (fino a 220 000 con la grafica alta), fitti nei
prati e nelle capezzagne, radi nel bosco e nei cortili, che si piegano col vento, prendono il colore del suolo
sotto e ricevono le ombre degli alberi. I prati hanno chiazze più secche e più fitte a varie scale, e sui
pendii ripidi affiorano terra e roccia.

**Modalità di partenza** (si sceglie nel menu):

- **col paracadute** (facilitata): durante la discesa si vede dall'alto tutta l'area con la lanterna, e si
  può guidare un po' il paracadute;
- **risveglio**: si aprono gli occhi (vista sfocata, un paio di battiti di palpebre) già a terra, in un punto
  qualsiasi dell'area, anche vicino al confine, e rivolti in una direzione a caso. Non si è visto nulla
  dall'alto: la lanterna è segnata sulla mappa, ma bisogna capire dove ci si trova confrontando la carta
  con quello che si vede attorno (rilievi, boschi, case, campanili).

La lanterna è sempre raggiungibile dal punto di partenza. Attorno all'area di gioco si vedono le colline
reali fino a ~12 km. A fine partita vedi dall'alto il percorso che hai fatto.

**Gare, sfide e classifica:** alla prima visita il gioco chiede il nome. Ogni partita è una gara: area,
lanterna, meteo e partenza dipendono da un seme, quindi chi apre il link della gara («Sfida qualcuno:
condividi la gara» a fine partita, o la copia del link) ritrova esattamente la stessa sfida. Chi trova la
lanterna entra nella classifica della gara; «Classifica delle gare» nel menu elenca le gare più giocate e
più recenti, con il record e i tempi, e si può giocarle subito. La classifica è online (Firestore) se il
progetto Firebase è configurato (`src/net/config.ts`), altrimenti resta sul dispositivo.

## Comandi

| | Joypad | Tastiera e mouse |
|---|---|---|
| Muoversi | levetta sinistra | W A S D / frecce |
| Guardarsi intorno | levetta destra | mouse (clic per catturarlo) |
| Correre | A o grilletto destro | Shift |
| Saltare (fossi e ruscelli) | B | Spazio |
| Mappa | Y o Back | M o Tab |
| Arrampicarsi / entrare / uscire / salire e scendere da bici e monopattino | X | E |
| Binocolo | LB (tenuto) | tasto destro del mouse (tenuto) o B |
| Segnaposto (casa o albero nel mirino; sulla mappa: sotto il mirino, o clic/tocco) | RB | Q |
| Mappa: zoom / spostarsi | croce su-giù / levetta destra | rotella o + − / trascinare |
| Dentro un edificio: piano su/giù, finestra | levetta sinistra | frecce / W A S D |
| Pausa | Start | Esc o P |

Su telefono e tablet: in basso a sinistra i pulsanti **Cammina** e **Corri** (tenuti premuti, si va dove si
guarda) e **Salta**; trascinando il dito sul resto dello schermo ci si guarda intorno (durante la caduta si
guida il paracadute, dentro un edificio si cambia piano e finestra). In alto a sinistra pausa, mappa,
binocolo e segnaposto.

**Salto:** fossi e ruscelli (non fiumi e canali) si possono saltare. Prendendo la rincorsa si superano circa
3,5 m, camminando meno di 2 m (solo i fossi stretti); se il salto è troppo corto si finisce coi piedi in
acqua e si torna sulla riva di partenza. Ogni salto costa un po' di fiato.

Si può aprire direttamente un'area con un link: `?lat=45.315&lon=11.69&r=800`.

## Sviluppo

```bash
npm install
npm run dev      # server di sviluppo su http://localhost:5173
npm test         # test unitari (vitest)
npm run build    # build statico in dist/
```

Struttura:

- `src/data/` – download e conversione dei dati: altimetria (`elevation.ts`), OpenStreetMap (`osm.ts`),
  tipi di suolo e griglia del terreno (`landcover.ts`)
- `src/world/` – costruzione della scena 3D: terreno, vegetazione, edifici, lanterna
- `src/game/` – logica di gioco: input (joypad/tastiera), movimento, posizionamento, fasi della partita
- `src/ui/` – mappa di selezione (Leaflet), nome del giocatore, classifiche
- `src/net/` – gare (seme, link) e classifica (Firestore via REST, o sul dispositivo)

### Classifica online (Firebase)

1. Su [console.firebase.google.com](https://console.firebase.google.com) crea un progetto (Analytics non serve).
2. *Build › Firestore Database › Crea database*, in modalità produzione, sede in Europa (es. `eur3`).
3. Nella scheda *Regole* incolla il contenuto di [`firestore.rules`](firestore.rules) e pubblica.
4. *Impostazioni progetto › Le tue app › Web (`</>`)*: registra l'app e copia `apiKey` e `projectId` in
   `src/net/config.ts` (sono valori pubblici: i permessi li danno le regole).

Gli indici di Firestore creati in automatico bastano. I tempi vengono dal browser di chi gioca: le regole
impediscono di modificare o cancellare i tempi e i record, ma non possono verificare che un tempo sia vero.

## Dati e crediti

- Mappa e suolo: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, via Overpass API
- Altimetria: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen, AWS Open Data)
- Alberi: [ez-tree](https://github.com/dgreenheck/ez-tree) di Daniel Greenheck (MIT), con le sue texture di
  foglie e cortecce (cortecce da [Poly Haven](https://polyhaven.com) e [TextureCan](https://www.texturecan.com), CC0)
- Resa finale: [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib) e
  [N8AO](https://github.com/N8python/n8ao) (CC0); motore 3D [three.js](https://threejs.org) (MIT)
