// Run with Node 18+ from any directory. One character = one square pixel.
// . transparent, S stage, C chrome, B border, V velvet, R curtain folds,
// r vermilion, G gold, g brass, Y light, W ivory, H silver, h hair shadow,
// F skin, f blush, K ink, J jacket, L lapel, A piping, M mint, o rosewood.
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export { colors, left, right, working, downbeat, isMain };

// True when the module is the script being run, also through a symlinked path.
function isMain(moduleUrl, argv1) {
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return pathToFileURL(argv1).href === moduleUrl;
  }
}

const colors = {
  S: "#0e1322", C: "#161c2e", B: "#2c3553", V: "#542338", R: "#94394b",
  r: "#e2665b", G: "#d9a441", g: "#976132", Y: "#ffe092", W: "#fff5de",
  H: "#d0d4e3", h: "#8793b6", F: "#f7be89", f: "#df8159", K: "#121424",
  J: "#38466a", L: "#5e78a5", A: "#96b2de", M: "#79b791", o: "#a44932",
};

// Facing the audience, baton upright, fermata overhead.
const blocked = [
  "......rrrr......",
  ".....r....r.....",
  "....r..rr..r....",
  "................",
  ".....W.WWWW.....",
  "....WWWWWWHH....",
  "..Y.WHFFFFWH....",
  "..W.HFKFFKFH....",
  "..W..fFFFFf.....",
  "..W..JrGGrJ.....",
  ".WWGLJHWWLJL....",
  "..HJJJGWHJJL....",
  ".....JJGJJ.WW...",
  "....hJL.JLh.H...",
  "......J.J.......",
  ".....HH.HH......",
];

// The two beats share a silhouette from the shoulders down.
const working = [
  "................",
  "...............Y",
  "...............W",
  ".....W.WWWW...W.",
  "....WWWWWWHH..W.",
  "...HWWWHHHHW.W..",
  ".WW.WHHHHhH.WW..",
  ".HW.hHHhhhH.GH..",
  "..GJ.hhhhh.JL...",
  "..LJLAJJJJALJ...",
  "...JJJJJJJJJ....",
  ".....JLGGLJ.....",
  ".....JJJJJJ.....",
  "....hJL..LJh....",
  ".....JJ..JJ.....",
  "....HHH..HHH....",
];

const downbeat = [
  "................",
  "................",
  "................",
  ".....W.WWWW.....",
  "....WWWWWWHH....",
  "...HWWWHHHHW....",
  "....WHHHHhH.....",
  "....hHHhhhH....Y",
  ".....hhhhh....W.",
  ".WW.LAJJJJAL.W..",
  ".HWGJJJJJJJGWW..",
  "...LJJLGGLJJH...",
  ".....JJJJJJ.....",
  "....hJL..LJh....",
  ".....JJ..JJ.....",
  "....HHH..HHH....",
];

// A low bow with the baton behind the tails.
const done = [
  "................",
  "................",
  "......M.....Y...",
  "..Y..MMM........",
  ".YYY..M....LL...",
  "..Y......LLJJJ..",
  "....WWWWWJGJLJ..",
  "...WWWHHWHJGW.W.",
  "..HWHHHHHHJLH..Y",
  "...hHFHFFhJJ....",
  "....fKKFrJJL....",
  ".....FFWWJJLh...",
  "......WH.JJ.L...",
  "........JJJ.....",
  "........JLJ.....",
  "......HHHHH.....",
];

// Sitting on a brass stool beneath an eighth rest.
const idle = [
  "................",
  "...........YY..Y",
  "...........YYYY.",
  ".............Y..",
  "............Y...",
  ".....WWWW.......",
  "....WWWWWH......",
  "...HWWWHHF......",
  "....HHhFFK......",
  "....hhHfFFF.....",
  ".....LJWr.......",
  ".....JJGWWWWWY..",
  ".....JLJJJL.....",
  "....gGGGg.J.....",
  "....g...g.J.....",
  "...gg...ggHH....",
];

// Session icons. A diagonal violin and upright cello keep distinct silhouettes.
const violin = [
  "............ggY.",
  "...........Ggoo.",
  "..........gYgG..",
  "..........hJ....",
  ".......ooHJ.....",
  "......oFGHo.....",
  "......rGHJog....",
  "...oogYHJgo.....",
  "..oFFGHJo.......",
  ".oFYgHJg........",
  ".rFgWHoGg.......",
  ".oGJggGro.......",
  "..JJoGro........",
  "..gogoo.........",
  "................",
  "................",
];
const trumpet = [
  "................",
  "................",
  "..............Y.",
  ".............YG.",
  "....W.W.W...YGG.",
  "....g.g.g..YGFg.",
  "H..GYYYYYYYGGGg.",
  "WYYGGGGGGGGGGgg.",
  "H.G.g.g.g.goggG.",
  "..G.H.H.H.G.ogG.",
  "..gYGGGGGGg..oG.",
  "...ggggggg....G.",
  "................",
  "................",
  "................",
  "................",
];
const cello = [
  ".......GG.......",
  "......gYYg......",
  ".......hJ.......",
  ".......hJ.......",
  ".....goHJoo.....",
  "....gFGHJogV....",
  "....oGgHJgoV....",
  ".....ogHJgV.....",
  "....orVHJVoo....",
  "...oFGVYYVgoV...",
  "...rGgoJJgooV...",
  "...oFggJJoooV...",
  "....oogJJooV....",
  ".....VVggVV.....",
  ".......H........",
  ".......h........",
];
const snare = [
  "................",
  ".Y............Y.",
  "..GG........GG..",
  "....GG....GG....",
  "......GYYG......",
  "....HHYGGYHH....",
  "..HHYWWHHWWYHH..",
  ".AHWWWWWWWWWWHA.",
  ".JLHHHHHHHHHHLJ.",
  ".GrJLLLLLLLLJrG.",
  ".HVrGrrGGrrGrVH.",
  ".HrHVoHooHoVHrH.",
  ".GHoVroVVorVoHG.",
  "..LLHHHHHHHHLL..",
  "....JJLLLLJJ....",
  "................",
];

// The stage wings face inward. Brass on one side and strings on the other.
const left = [
  "RVRVVRVg..............",
  "RVRVRVg........G......",
  "RVRVVg....g...GGG.....",
  "VRVVg..........G......",
  "VRVg..............GG..",
  "VRg..hhh..........G...",
  "Vg..hLLJh...ooo..GG...",
  "GG..JLLJF..oggo.......",
  "VR..JJhFK..ooFF.....Y.",
  "VR...JFF....oFK..Y.GY.",
  "VR..LJWG.....FFGGGGGY.",
  "RV..JJJF...LJWH..H.GY.",
  "RV..JLo.g.LJJJJ.....Y.",
  "V..JJJgo..JJJLJJ......",
  "...JJogoo.ggggggg.....",
  "....ogogo..J.J........",
  "BBBBBBoBBBBBBBBBBBBBBB",
  "CCCCCgCCCCCCCCCCCCCCCC",
];
const right = [
  "RVRVVRVg..............",
  "RVRVRVg....G..........",
  "RVRVVg....GGG.....GG..",
  "VRVVg......G......G...",
  "VRVg............GGG...",
  "VRg..ooo.....g..GG....",
  "Vg..oggo...LJJJ.......",
  "GG..ooFF..LJJJH....H..",
  "VR...oFK..LJJFF...H...",
  "VR...oFF...JJFK..H....",
  "VR..LJWo....JFFgH.go..",
  "RV..JJJg...LJWHogo....",
  "RV..JLog..LJJFgoo.....",
  "V..JJogoo.JJJLJ.......",
  "...JogYgo.ggggggg.....",
  "....oogoo..J.J........",
  "BBBBBBoBBBBBBBBBBBBBBB",
  "CCCCCgCCCCCCCCCCCCCCCC",
];

const stage = left.map((row, y) => {
  const podium = ["..YGGGGGGGGGGY..", "..goooooooooog.."];
  return row + (podium[y - 16] ?? ".".repeat(16)) + [...right[y]].reverse().join("");
}).map(row => row.replaceAll(".", "S"));

// Combine same-color runs into one path per ink. Integer coordinates keep
// adjacent pixels flush, even in SVG viewers that ignore crispEdges.
function pixels(rows, width) {
  const paths = new Map();
  for (const [y, row] of rows.entries()) {
    if (row.length !== width) throw new Error(`Expected ${width} pixels in row ${y}: ${row}`);
    for (const match of row.matchAll(/(.)\1*/g)) {
      const ink = match[1];
      if (ink === ".") continue;
      if (!colors[ink]) throw new Error(`Unknown ink ${ink} in row ${y}`);
      const n = match[0].length;
      const run = `M${match.index} ${y}h${n}v1h-${n}z`;
      paths.set(ink, (paths.get(ink) ?? "") + run);
    }
  }
  return Array.from(paths, ([ink, d]) => `  <path fill="${colors[ink]}" d="${d}"/>`).join("\n");
}

function write(mod, name, width, height, content) {
  const folder = new URL(mod === "icons" ? "../icons/herchestra/" : `../mods/herchestra-${mod}/`, import.meta.url);
  mkdirSync(folder, { recursive: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width * 4}" height="${height * 4}" shape-rendering="crispEdges">
${content}
</svg>
`;
  writeFileSync(new URL(`${name}.svg`, folder), svg);
}

if (isMain(import.meta.url, process.argv[1])) {
  for (const [name, grid] of Object.entries({ violin, trumpet, cello, snare })) {
    if (grid.length !== 16) throw new Error(`Expected 16 rows for ${name}`);
    write("icons", name, 16, 16, pixels(grid, 16));
  }

  for (const [name, grid] of Object.entries({ blocked, working, downbeat, done, idle })) {
    if (grid.length !== 16) throw new Error(`Expected 16 rows for ${name}`);
    // Both beats have the same opaque backdrop, even on the narrow rail.
    const beat = name === "working" || name === "downbeat";
    const rows = beat ? grid.map(row => row.replaceAll(".", "S")) : grid;
    const art = pixels(rows, 16);
    write("conductor", name, 16, 16, art);
    if (name === "blocked" || name === "done") write("toast", name, 16, 16, art);
  }
  write("conductor", "stage", 60, 18, pixels(stage, 60));

  // Settings loads this installed thumbnail. The recipe uses the full screenshot.
  write("conductor", "preview", 144, 92, `  <rect width="144" height="92" rx="6" fill="${colors.C}"/>
  <path fill="${colors.S}" d="M44 15h7V6h30v9h58v72H44z"/>
  <path fill="${colors.B}" d="M44 50h95v1H44zM6 32h32v1H6zM6 82h32v1H6z"/>
  <path fill="${colors.h}" d="M6 8h29v3H6zM13 18h18v2H13zM13 25h12v2H13zM13 39h21v2H13zM13 46h16v2H13zM51 30h37v2H51zM51 65h49v2H51z"/>
  <path fill="${colors.G}" d="M6 17h4v4H6zM6 38h4v4H6zM57 10h17v2H57zM51 23h18v2H51zM51 58h18v2H51z"/>
  <path fill="${colors.M}" d="M6 24h4v4H6zM6 45h4v4H6zM51 37h18v2H51zM51 72h26v2H51z"/>
  <g transform="translate(6 50) scale(2)">
${pixels(working, 16)}
  </g>`);
}
