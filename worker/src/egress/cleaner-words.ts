// Vocabularios del limpiador local (cleaner.ts): qué parece una persona y qué parece un comercio.
// Todo en minúsculas y sin acentos. Son listas genéricas de nombres corrientes: ningún dato real.

const set = (...blocks: string[]) => new Set(blocks.join(" ").split(/\s+/).filter(Boolean));

/** Nombres de pila que apenas son otra cosa. */
export const FIRST_NAMES = set(
  `aaron abigail adam adrian agnes aidan aisha alan alastair albert alejandra alejandro alex alexander
  alexandra alfonso alfred alfredo alice alicia alison alistair alvaro amanda amelia amparo amy ana
  andre andrea andreas andrei andres andrew andrzej angela angelica anita ann anna anne annette anthony
  antonio antony anya araceli arthur arturo ashley barbara barnaby barry beatrice beatriz begona ben
  benedict benjamin bernard bernardo beth bethany blanca brenda brian bridget bruno bryan caitlin callum
  cameron carla carlos carmen carol carole caroline catalina catarina catherine cathy cecilia celia
  charles chris christian christina christine christopher claire clara clare claudia clive colin concepcion
  connor consuelo cornelius craig cristian cristina cristobal cynthia daniel daniela danielle darren david
  deborah debra denise dennis derek diana diane diego dieter dolores dominic donald donna dorothy douglas
  duncan duarte dylan edith eduardo edward edwin eileen elaine elena eleanor elias elisa elizabeth ellen
  ellie elsie emilia emilio emily emma emmanuel encarnacion enrique eric erik ernesto esteban esther
  eugenia eugenio eva evelyn ezekiel fabio fatima federico felicity felipe felix fernanda fernando fiona
  florence florin francesca francis francisca francisco frederick gabriel gabriela gareth gary gavin
  gemma geoffrey george georgina gerald gerard gerardo gillian gloria goncalo gonzalo gordon graham
  gregorio gregory grzegorz guillermo gustavo hannah harold harriet hazel heather hector helen helena
  henrique henry herbert howard hugh ian ignacio ignatius igor imogen ines inmaculada ioana ion irene
  isaac isabel isabella isobel ivan jacob jacqueline jaime jake james jamie jan jane janet janice jasmine
  jason javier jean jeffrey jenna jennifer jeremy jerome jessica jill joan joana joanna joanne joao joaquin
  jodie joe joel john johanna jonathan jordi jorge jose josef josefa josefina joseph josephine joshua
  juan juana judith julia julian juliana julie juliet julio karen karl kate katarzyna katherine kathleen
  kathryn katie keith kelly kenneth kevin kimberley kirsty krzysztof kyle laura lauren laurence lawrence
  leanne leocadia leonard leonardo leticia lewis liam linda lisa lorena lorenzo lorraine louis louise
  lourdes lucas lucia lucy luis luisa luke lynn maciej magdalena malcolm malgorzata manuel manuela marcel
  marcelo marcia marcin marco marcos marcus margaret margarita maria marian mariana marie marilyn mario
  marion marta martha martin martyn mary mateo mateusz matilda matthew maureen maurice megan melanie
  melissa mercedes michael michal michelle miguel mihai mike milagros miriam mohamed mohammed monica
  montserrat morgan morwenna muhammad nadia nancy naomi natalia natalie natasha nathan neil nicholas nicola
  nicolas nicole nigel noelia nuno oliver olivia olwen oscar owen pablo paloma pamela patricia patricio
  patrick paul paula paulina paulo pawel pedro penelope peter philip philippa phillip phoebe phyllis piotr
  priscilla rachel rafael ramon raquel raul rebecca remedios renata ricardo richard robert roberto robin
  rocio rodrigo roger roland ronald rosa rosalind rosario roser rosemary ruben rupert russell ruth ryan
  salvador samantha samuel sandra santiago sara sarah scott sean sebastian sergio seraphina sharon sheila
  shirley silvia simon simone sofia sonia sophia sophie stacey stefan stephanie stephen steven stewart
  stuart susan susana suzanne sylvia tamara tania tatiana teresa terence theodore theresa thomas tiago
  timothy tobias tomas tomasz tony tracey tracy trevor ulrich ursula valentina valeria vanessa vasile
  veronica vicente victor vincent violeta vivian walter wayne wendy wilhelmina william wojciech xavier
  yolanda yvonne zachary zoe zofia`,
);

/** Nombres de pila que también son palabras, sitios o marcas: solo cuentan junto a un apellido corriente. */
export const AMBIGUOUS_FIRST_NAMES = set(
  `alba amber angel april august aurora autumn bill brooke carolina charlie charlotte chelsea chloe
  consuelo daisy dale dawn dean don eden elliot faith florence fran frank franco george glen grace grant
  guy harry heath holly hope hugo iris isla ivy jack jade jasmine jesus joy june kay kent kim lance lee leo
  lily lola lorna luna luz marina mark max may mercedes mia mick mila miles milo nick nieves noah norma olive
  opal paris pat pearl penny pilar poppy ray reina rob rod rose rosie ruby sally sam savannah scarlett
  sierra sky skye sol stella sunny summer ted terry tim tom trinidad victoria viola violet virginia vera
  will willow winter wolf`,
);

/** Apellidos corrientes (inglés, español, portugués, polaco). */
export const SURNAMES = set(
  `adams aguilar ahmed alexander ali allen almeida alonso alvarez anderson andrade andrews armstrong
  arnold atkinson austin bailey barker barnes barrett bennett blanco booth bradley brady brooks brown
  bryant burgess burke burns butler byrne caballero cabrera calvo campbell campos cano carpenter carr
  carrasco carroll carter carvalho castillo castro chapman chavez clark clarke clayton coleman collins
  cooper correia cortes costa cox cruz cunningham daly davidson davies davis dawson delgado diaz dixon
  dominguez doe donnelly doyle duarte duffy duncan dunn edwards elliott ellis evans farrell ferguson
  fernandes fernandez ferreira fisher fitzgerald fleming fletcher flores foster fowler franklin fraser
  freitas fuentes gallagher gallego garcia gardner garrido gibbs gibson gil gimenez goddard gomes gomez
  goncalves gonzalez goodwin gordon graham grant gray greene griffiths guerrero gutierrez hall hamilton
  harding harper harris harrison hart harvey hawkins henderson henry hernandez herrera herrero hidalgo
  higgins holmes hopkins howard howell hudson hughes hunt hussain ibanez iglesias jackson jacobs james
  jenkins jennings jimenez johnson johnston jones jordan joyce kaur kelly kennedy khan knight kowalski
  lambert lawson leblanc leon lewis lloyd lopes lopez lorenzo lowe lozano macdonald mackenzie marin
  marques marquez marshall martin martinez martins mason matthews mccarthy mcdonald mckenzie medina mendes
  mendez miller mills mitchell molina montero moore morales moran moreno morgan morris morrison mullen
  munoz murphy murray navarro nelson newman nguyen nicholson nieto nowak nunez oliveira ortega ortiz osborne
  owen palmer parker parsons patel patterson pearce pearson pena pereira perez perkins perry peters peterson
  phillips pinto porter powell prieto quinn ramirez ramos reid reis renouf reyes reynolds ribeiro richards
  richardson rivera roberts robertson robinson rodrigues rodriguez rogers rojas romero rose ross rubio
  ruiz russell ryan sanchez sanders santana santos sanz saunders scott serrano sharp shaw silva simmons
  simpson singh smith soto sousa spencer stevens stevenson stewart stone suarez sullivan sutton taylor
  thomas thompson thomson torres tucker turner vargas vasquez vazquez vega vidal walker wallace walsh ward
  warren watkins watson watts webb wells west wheeler white wilkinson williams williamson willis wilson
  wright wojcik young`,
);

/** Apellidos que también son palabras: solos, sin inicial ni tratamiento, no se tapan. */
export const WORDY_SURNAMES = set(
  `austin bailey baker banks barber bell bird bishop black blanco booth bridge brook brooks brown bush
  butler carpenter carter castle castillo church cook cooper costa cox cross cruz day dean dolphin farmer
  field fields fisher flores ford forest foster fox franklin gardener garland gold grant gray green hall
  hand harper hart heath hill holland holly hudson hunt hunter jackson jordan king knight lake lamb lane
  leaf little long love marin marina march marsh mason medina mills miller moon morales navarro nelson
  north page palmer park parker parks penny pinto pond pool porter price ramos rice rivera river rose
  royal rubio sharp shepherd silva south spring star stone summers taylor torres trees turner vega walker
  wall ward warren waters webb wells west white wolf wood woods young york`,
);

/** Sociedades: tras una de estas, lo anterior es una empresa. */
export const LEGAL_WORDS = set(
  `ltd limited plc llp llc inc corp corporation co company sl slu sa sau sll slp scp cb sc gmbh ag bv nv srl
  spa sarl sas lda limitada sociedad cic cio sociedade`,
);

/** Oficios y tipos de comercio: el nombre que los acompaña es un comercio, no una persona. */
export const TRADE_WORDS = set(
  `academy accountancy accountants advocates agency airlines airways antiques apparel architects asesores
  asesoria associates association autos bakers bakery bank banco bar barbers bazaar beauty bicycles bikes
  bistro boats bookkeeping bookkeepers books bookshop boutique brasserie brewery bros brothers builders building burger butchers
  cafe cafeteria cakes camping carniceria carpentry carpets carpinteria cars catering centre center charity
  chemist chemists church cinema clinic clinica clothing club coffee college colmado construction
  construcciones consultants consultores contractors cooperative council couriers creative dairy deli
  dental dentist design designs developments digital distribution distribuciones drinks electrical
  electricals electricians electronics energy energia engineering engineers enterprises estates
  estudio events express farm farms fashion ferreteria fish fisheries fitness flooring florist florists flowers
  food foods foundation fruteria funeral furniture garage garages garden gardens gasolinera gestoria
  glass global golf government graphics grill grocers grocery group grupo gym hair hairdressers hardware health
  heating holdings homes hospital hostel hotel hotels imprenta industries inmobiliaria inn instalaciones
  interiors international investments jewellers joiners joinery kebab kitchen kitchens landscapes laundry legal
  libreria lounge managers management market marketing markets media medical metals mktplace marketplace
  motor motors movers music nails nursery opticians optica painters painting panaderia papeleria partners
  partnership peluqueria petrol pets pharmacy farmacia photography physio pizza pizzeria plasterers
  plumbers plumbing post practice press print printers printing productions properties property pub
  publishing rail railways realty recruitment removals rentals residencia restaurant restaurante retail
  roofing sailing salon sandwiches scaffolding school security shipping shoes shop shops software
  solicitors solutions sons son sports station stationers stationery store stores studio studios suministros
  supermarket supermarkets supermercado supermercados surgery surveyors systems tailor tailors talleres
  taller taxi taxis tea tech technologies technology telecom telecoms theatre tienda tiles timber tools toys
  traders trading transportes trust tyres university upholstery vets veterinary veterinario wholesale
  windows wines workshop yacht yachts abogados chez airport aeropuerto clothes foundation hijos hermanos
  printer paper plumber electrician builder trains train tram trams bus buses coaches ferries ferry aviation air cruises tours tourism travels network networks
  wireless fibre fiber power solar renewables waste recycling courier logistics freight haulage cloud data labs apps
  finance financial assurance brokers broker lettings auctions vineyard bakehouse canteen diner takeaway grocer butcher
  florist newsagent newsagents tobacconist tyre motorcycles cycles marine chandlery boatyard vet kennels cattery
  playgroup dance museum gallery zoo leisure wellness therapy physiotherapy osteopath laboratory orthodontics
  ironmongers locksmith locksmiths glaziers decorators carpenters welding drainage pools landscaping gardening signage
  society institute authority ministry department mutual union broadcasting radio tv news magazine games gaming
  ferrocarriles trenes autobuses aerolineas energias telefonia telecomunicaciones mensajeria transporte logistica
  hosteleria heladeria pasteleria charcuteria pescaderia floristeria joyeria zapateria lavanderia tintoreria academia
  autoescuela guarderia veterinaria ayuntamiento universidad correos bodega bodegas cerveceria meson hogar`,
);

/** Suministros y servicios: conceptos que, detrás de un nombre desconocido, dicen que es una empresa. */
export const SERVICE_WORDS = set(
  `electric electricity electricidad water agua gas insurance seguros broadband internet mobile movil services servicio
  servicios supplies materials materiales cleaning limpieza maintenance mantenimiento repair repairs consulting
  consultoria training formacion hosting parking travel fuel combustible utilities`,
);

/**
 * Palabras corrientes de una fila o de un documento que nunca forman parte de un nombre: cortan
 * el tramo. Conceptos, marcas del banco, meses, sitios y conectores.
 */
export const STOP_WORDS = set(
  // Conceptos.
  `rent rental alquiler arrendamiento renta insurance seguro seguros loan prestamo hipoteca mortgage
  repayment amortizacion tax taxes impuesto impuestos rates vat iva gst irpf refund reembolso devolucion
  invoice invoices inv factura facturas fra fee fees comision comisiones interest intereses deposit deposits
  fianza deposito dividend dividendo dividends pension savings ahorro ahorros utilities electric electricity
  electricidad luz water agua gas phone telefono mobile movil internet broadband subscription suscripcion
  cuota community comunidad colegio maintenance mantenimiento repair repairs reparacion fuel combustible
  funds fund fondos intro introduced parking aparcamiento garaje travel viaje office oficina supplies materials material materiales expense
  expenses gastos bonus payroll monthly mensual weekly semanal annual anual quarterly trimestral advance
  anticipo salary salaries nomina wages sueldo salario owner socio capital drawings own account accounts cuenta
  cuentas propia between entre goods service services servicio servicios consulting consultoria training
  formacion cleaning limpieza licence license licencia uniform uniformes dinner cena lunch comida boat barco
  birthday gift regalo holiday vacaciones charge charges cargo cargos cash efectivo withdrawal reintegro
  atm cajero ticket tickets tip tips delivery envio shipping course curso session consultation consulta
  labour labor hours hour horas hora days day dias dia unit units each item items work works trabajo job
  flyers printed advert ads advertising publicidad website hosting domain equipment equipo stock order
  pedido booking reserva help thanks thank gracias family friend house home casa flat piso car coche van`,
  // Marcas de operación y campos.
  `mb way tfr trf fpi fpo fps bgc bacs chaps dd ddr so sto chq cheque cheques talon bizum paypal faster fast payment
  payments pago pagos giro credit credits debit debits direct standing transfer transfers transferencia
  transferencias traspaso wire domiciliacion adeudo adeudos recibo recibos orden permanente card visa
  mastercard maestro amex contactless pos tarjeta compra purchase purchases online web app sepa swift bic iban
  paid pay received recibido recibida enviado sent bp cr dr ob ibp mob ref refs reference referencia
  concepto number no num numero nr ending code sort date fecha value valor balance saldo opening closing
  inicial final brought carried forward statement extracto page pagina period periodo amount importe total
  subtotal quantity qty cantidad price precio description descripcion details detalle detalles due paid
  vencimiento terms currency gbp eur usd jep pounds euros from to for by on at in into of via with the and or
  per a an en el los las por para con sin favor payee beneficiary beneficiario ordenante titular holder name
  nombre customer client cliente attn attention contact contacto address direccion email tel fax our your
  my mi su please make new nuevo change net gross bruto neto rate tipo base company registered registration
  business personal current corriente bank banco banking branch sucursal method metodo type status note
  notes nota signed signature firma team sales admin manager support reception summary resumen transaction
  transactions movimientos movements money main joint various misc other others otros varios unknown general`,
  // Fechas.
  `jan feb mar apr jun jul aug sep sept oct nov dec january february march april june july august
  september october november december ene abr ago dic enero febrero marzo abril mayo junio julio agosto
  septiembre octubre noviembre diciembre monday tuesday wednesday thursday friday saturday sunday mon tue wed
  thu fri sat sun lunes martes miercoles jueves viernes sabado domingo today week month year semana mes ano`,
  // Sitios y colores que encabezan comercios.
  `jersey guernsey uk gb ci england britain british london spain espana madrid barcelona ireland europe channel
  island islands isles states helier town city harbour marina airport beach north south east west central
  national royal international local street road avenue square blue red green golden silver big little old great
  grand super best first one two three plus pro premium standard basic`,
);

/** Palabras que por sí solas no señalan a nadie cuando salen de un nombre privado de varias palabras. */
export const PARTICLES = set("de del la las los da das do dos di van von der den le el y e bin al san ten ter mac mc");

export const HONORIFICS = set("mr mrs ms miss mx dr sr sra srta don dona dna sir dame prof");

/** Marcas y comercios, sobre todo los que llevan nombre de persona. */
export const BRANDS: readonly string[] = `
marks & spencer|marks and spencer|john lewis|waitrose|tesco|sainsburys|asda|morrisons|aldi|lidl|co op|iceland
wh smith|w h smith|whsmith|paul smith|ted baker|laura ashley|hugo boss|calvin klein|tommy hilfiger|ralph lauren
jack wills|jo malone|jimmy choo|tom ford|frankie & bennys|frankie and bennys|papa johns|adolfo dominguez|john deere
levi strauss|ann summers|ben sherman|thomas cook|ernest jones|harvey nichols|dorothy perkins|mary kay
charles tyrwhitt|oliver bonas|jamie oliver|thomas pink|fred perry|karen millen|miss selfridge|mr porter|mr kipling
mr muscle|dr martens|doc martens|dr oetker|harry ramsdens|ben & jerrys|ben and jerrys|jack daniels|johnnie walker
charlotte tilbury|bobbi brown|kate spade|michael kors|stella mccartney|alexander mcqueen|louis vuitton|marc jacobs
jd wetherspoon|j d wetherspoon|h samuel|f hinds|tk maxx|t k maxx|b & q|b and q|b&q|h & m|h&m|c & a|m & s|m&s
robert dyas|lloyds|barclays|santander|natwest|hsbc|revolut|monzo|starling|wise|stripe|paypal|sumup|zettle|square
amazon|ebay|etsy|apple|google|microsoft|adobe|netflix|spotify|openai|vodafone|orange|movistar|iberdrola|endesa|naturgy
costa coffee|burger king|pret a manger|uber eats|just eat|mcdonalds|starbucks|subway|kfc|greggs|nandos|dominos
el corte ingles|corte ingles|mercadona|carrefour|dia|zara|mango|leroy merlin|media markt|decathlon|ikea|repsol|cepsa
easy jet|easyjet|ryanair|british airways|blue islands|condor ferries|aurigny|jt global|sure|airtel|hmrc
screwfix|toolstation|travis perkins|howdens|wickes|halfords|argos|currys|boots|superdrug|next|primark|holland & barrett
holland and barrett|dunelm|royal mail|parcelforce|dhl|fedex|ups|trustpilot|canva|dropbox|zoom|slack|xero|quickbooks|sage
don simon|mercedes benz|rolls royce|aston martin|harley davidson|morgan stanley|jp morgan|charles schwab|american express`
  .split(/[|\n]/)
  .map((brand) => brand.trim())
  .filter(Boolean);

/** Localidades: solas no son una dirección; junto a una calle o un código postal, sí. */
export const PLACES: readonly string[] = `
st helier|st. helier|saint helier|st saviour|st clement|st brelade|st peter|st lawrence|st john|st mary|st ouen|st martin
st aubin|gorey|grouville|trinity|st peter port|st sampson|jersey|guernsey|channel islands|isle of man|douglas|london
birmingham|manchester|leeds|liverpool|bristol|southampton|portsmouth|glasgow|edinburgh|cardiff|belfast|oxford|cambridge|york
reading|brighton|exeter|plymouth|nottingham|sheffield|leicester|newcastle|england|scotland|wales|united kingdom|uk|great britain
hampshire|surrey|kent|dorset|devon|essex|sussex|madrid|barcelona|valencia|sevilla|zaragoza|malaga|murcia|palma|bilbao|alicante
cordoba|valladolid|vigo|gijon|granada|cadiz|almeria|santander|burgos|salamanca|toledo|tenerife|las palmas|espana|spain`
  .split(/[|\n]/)
  .map((place) => place.trim())
  .filter(Boolean);

export const POSTCODE_AREAS = set(
  `ab al b ba bb bd bh bl bn br bs bt ca cb cf ch cm co cr ct cv cw da dd de dg dh dl dn dt dy e ec eh en ex fk
  fy g gl gu gy ha hd hg hp hr hs hu hx ig im ip iv je ka kt kw ky l la ld le ll ln ls lu m me mk ml n ne ng nn
  np nr nw ol ox pa pe ph pl po pr rg rh rm s sa se sg sk sl sm sn so sp sr ss st sw sy ta td tf tn tq tr ts tw
  ub w wa wc wd wf wn wr ws wv yo ze`,
);
