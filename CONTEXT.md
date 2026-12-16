# Fog of War

Mapa mundial personal donde la niebla cubre todo lo que el usuario no exploró y se despeja alrededor de cada lugar por el que pasó.

## Language

### Datos de ubicación

**Punto**:
Una posición geográfica registrada en un momento dado (latitud, longitud, fecha y hora), venga de donde venga.
_Avoid_: Registro, ubicación, coordenada, sample

**Fuente**:
El origen de un conjunto de Puntos (por ejemplo, un export de Google Takeout o un export de la Cronología del celular).
_Avoid_: Proveedor, input

**Importación**:
El acto de incorporar los Puntos de una Fuente al Historial del usuario. Es idempotente: importar dos veces lo mismo, o exports que se superponen, no duplica Puntos.
_Avoid_: Carga, sync, upload

**Punto repetido**:
Un Punto que coincide con otro ya existente en el instante (±1 s) y en la posición (a menos de ~20 m), venga de la misma Fuente o de otra. Se guarda uno solo y se registran todas sus Fuentes.
_Avoid_: Duplicado, colisión

**Punto impreciso**:
Un Punto cuya precisión estimada es peor que el umbral configurado. Se conserva en el Historial, pero no despeja Niebla.
_Avoid_: Punto malo, outlier

**Historial**:
El conjunto completo de Puntos del usuario, con toda su metadata original (fecha, Fuente, etc.), conservado aunque hoy solo se muestre el estado acumulado.
_Avoid_: Dataset, log, timeline

### Exploración

**Niebla**:
La capa que oculta las partes del mapa que el usuario no exploró.
_Avoid_: FOW, fog, máscara

**Radio de visión**:
La distancia alrededor de un Punto que se considera vista por el usuario; aproxima lo que una persona distingue con claridad a lo lejos (unos 100 m).
_Avoid_: Buffer, radio de despeje

**Trayecto**:
El tramo entre dos Puntos consecutivos del Historial, aproximado por la línea más corta entre ambos sobre el globo (arco de círculo máximo) sin importar cuánto tiempo pasó entre ellos. Despeja Niebla a lo largo de toda su línea, no solo en sus extremos.
_Avoid_: Segmento, ruta, tramo

**Velocidad de exploración**:
El umbral de velocidad (inicialmente 300 km/h) por encima del cual un Trayecto se considera transitado sin prestar atención, como en un vuelo.
_Avoid_: Velocidad máxima, umbral de vuelo

**Zona transitada**:
Lo despejado por Trayectos más rápidos que la Velocidad de exploración (típicamente vuelos): se ve a medias (Niebla al 50%). Si una zona es a la vez explorada y transitada, cuenta como explorada.
_Avoid_: Zona semi-explorada, zona vista

**Zona explorada**:
La unión de los Radios de visión de los Puntos y Trayectos del usuario que no son imprecisos ni más rápidos que la Velocidad de exploración. Cuenta aunque el usuario solo haya pasado por ahí, sin detenerse.
_Avoid_: Lugar visitado, área despejada, zona conocida

**Tamaño mínimo visible**:
El tamaño en pantalla por debajo del cual una Zona explorada no se achica al alejar el mapa, para que una visita breve siga notándose a escala de país o continente. No se usan regiones administrativas: pisar una provincia no la despeja entera.
_Avoid_: Generalización, nivel de detalle

### Visualización

**Estilo de mapa**:
Una de las apariencias intercambiables del mapa base y la Niebla (calles, estilo juego, satélite).
_Avoid_: Tema, skin, vista

**Niebla a una fecha**:
La Niebla calculada solo con los Puntos registrados hasta una fecha dada; el estado actual es la Niebla a la fecha de hoy.
_Avoid_: Snapshot, histórico
