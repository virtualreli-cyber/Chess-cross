# Chess Cross ♞

PWA personal de entrenamiento de ajedrez para Israel (~1700 Lichess → objetivo 2000+).
Método inspirado en Lotus Chess (sesiones cortas, repetición, líneas prácticas) con marca,
textos, tablero y cursos propios. Explicaciones del porqué y planes estratégicos en español.

## Qué funciona en esta primera versión (fase 0+1)

- **Hoy**: sesión guiada de 5/10/20 min (repasos espaciados + línea nueva) y entrenamiento
  libre **sin límite diario**. Racha y estadísticas.
- **Aperturas**: catálogo de 24 aperturas con mini-tablero, buscador y filtro por color.
  Cursos jugables completos: **Italiana** (blancas) y **Caro-Kann** (negras), cada uno con
  2 secciones, línea principal, variación y 2 líneas castigo. Entrenas jugando las jugadas;
  si fallas, flecha verde + explicación del porqué + repetición posterior.
- **Repetición espaciada** (SM-2) por posición: lo que fallas vuelve en 10 minutos y luego
  con intervalos crecientes. Progreso solo en el dispositivo (localStorage).
- **Puzzles**: 20 puzzles por nivel/tema, soluciones verificadas con Stockfish, rating propio.
- **Finales**: 6 posiciones jugables contra el motor con objetivo (mate, coronar, tablas).
- **Análisis libre**: tablero con FEN/PGN, deshacer, girar y análisis Stockfish con flecha,
  evaluación y línea principal.
- **Motor**: Stockfish 19 lite single-thread (WASM) en Web Worker, búsqueda por **nodos fijos**
  (120 000 en análisis): misma posición + mismos nodos = mismo resultado. Sin servidor.
- **PWA**: instalable, offline tras la primera carga (service worker + caché), iconos propios.
- **Datos**: exportar/importar progreso en JSON. Entrada preparada para Lichess (usuario
  guardado solo en el dispositivo; la conexión/importación llega en la siguiente fase,
  hecha por Israel dentro de la app, sin contraseña).

## Desarrollo

```bash
npm install
npm run dev      # desarrollo
npm test         # valida contenido (legalidad, mates) y determinismo del motor
npm run build    # genera dist/ listo para GitHub Pages
npm run smoke    # ejecuta el bundle de dist/ en jsdom y simula toques
```

## Despliegue en GitHub Pages

La app usa rutas relativas (`base: './'`), así que funciona bajo `usuario.github.io/<repo>/`
sin tocar nada. Opciones:

1. **GitHub Actions** (recomendado): sube el código fuente a un repo y usa un workflow que
   ejecute `npm ci && npm run build` y publique `dist/` con `actions/deploy-pages`.
2. **Manual**: `npm run build` y sube el contenido de `dist/` a la rama `gh-pages`
   (o a la carpeta que Pages sirva).

Notas: el repo y la web serán públicos (aceptado). El progreso, los errores y el usuario de
Lichess **nunca** se suben: viven en el navegador del dispositivo. Stockfish lite de un hilo
no necesita cabeceras COOP/COEP, que GitHub Pages no permite fijar.

## Licencias

- **Stockfish 19** (paquete npm `stockfish` 19.0.2, build lite single-thread): **GPL-3.0**.
  Texto en `dist/engine/GPL-3.0.txt`; fuente en https://github.com/nmrugg/stockfish.js y
  https://github.com/official-stockfish/Stockfish.
- **chess.js** 1.4.0: BSD-2-Clause.
- Tablero, iconos, cursos y explicaciones: propios. Sin marca ni contenidos de Lotus Chess.

## Qué falta (siguientes fases)

1. Catálogo completo tipo Lotus (150+ aperturas) con árboles desde datos abiertos de Lichess,
   cobertura medida por franja de Elo y explicaciones precalculadas por nodo.
2. Fundamentos desde cero hasta club, y niveles avanzado/profesional (estructuras, planes,
   finales de medio juego) para el salto 1700 → 2000+.
3. Puzzles por paquetes desde la base CC0 de Lichess, por nivel y tema.
4. Más finales (Lucena, Philidor completo, torre y peón, alfiles…) con repetición espaciada.
5. Importación Lichess dentro de la app (OAuth hecho por Israel), análisis de sus partidas
   y plan de aprendizaje personalizado con blancas y negras.
6. Sincronización opcional entre dispositivos (Cloudflare) si se quiere más adelante.

## Limitaciones honestas de esta versión

- Solo 2 cursos jugables; el resto del catálogo muestra la idea pero aún no se entrena.
- Puzzles de nivel básico-intermedio (700-1400): sirven para validar el sistema, no para
  el nivel 1700 de Israel todavía.
- Coronación automática a dama al tocar (sin selector de pieza).
- El progreso es por dispositivo/navegador; sin sincronización (exportar/importar manual).
- Verificación visual con navegador real pendiente: el Chromium del entorno de construcción
  no arrancó; se verificó con jsdom ejecutando el bundle y simulando toques, más curl sobre
  `dist/` servido en local.


## Créditos y licencias

- Piezas: conjunto **cburnett** de Colin M.L. Burnett, SVG distribuidos por Lichess
  (github.com/lichess-org/lila/tree/master/public/piece/cburnett), usados bajo licencia BSD.
- Motor: Stockfish (GPL-3.0), vía paquete npm `stockfish`.
- Reglas: chess.js (BSD-2-Clause).
- Importación Lichess: API pública de lichess.org, ejecutada desde el navegador del usuario;
  las partidas importadas se guardan solo en su dispositivo.
