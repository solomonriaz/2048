const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

// The game uses plain browser scripts, so load them into one global scope
const context = vm.createContext({ Math: Object.create(Math) });
for (const file of ["grid", "tile", "game_manager", "coach"]) {
  const name = path.join(__dirname, "../js", file + ".js");
  vm.runInContext(fs.readFileSync(name, "utf8"), context, name);
}
const { Analyzer, GameManager } = context;

// Make games repeatable
let seed;
context.Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const events = [];
function Input() {
  this.on = () => {};
  this.emit = (event, data) => events.push([event, data]);
}
function Storage() {
  this.getGameState = () => null;
  this.getBestScore = () => 0;
  this.setBestScore = this.setGameState = this.clearGameState = () => {};
}
function Actuator() {
  this.actuate = this.continueGame = () => {};
}

function createGame(gameSeed) {
  seed = gameSeed;
  const game = new GameManager(4, Input, Actuator, Storage);
  game.keepPlaying = true;
  return game;
}

const board = (rows) => [0, 1, 2, 3].flatMap((x) => rows.map((row) => row[x]));

test("moves tiles exactly like the game", () => {
  const analyzer = new Analyzer(4);
  let moves = 0;
  for (let i = 1; i <= 20; i++) {
    const game = createGame(i);
    // Leave out the new tile, to compare the move itself
    game.addRandomTile = () => {
      moves++;
      assert.deepEqual([...analyzer.fromGrid(game.grid.cells)], expected);
      GameManager.prototype.addRandomTile.call(game);
    };
    let expected;
    while (!game.over) {
      const direction = Math.floor(context.Math.random() * 4);
      const result = analyzer.move(analyzer.fromGrid(game.grid.cells), direction);
      const before = moves;
      expected = result && [...result];
      game.move(direction);
      assert.equal(moves > before, result !== null);
    }
  }
  assert.ok(moves > 1000);
});

test("tells the coach about the board before the move", () => {
  const game = createGame(1);
  const before = JSON.stringify(game.grid.serialize().cells);
  events.length = 0;
  for (let direction = 0; !events.length; direction++) game.move(direction);
  assert.equal(events[0][0], "moved");
  assert.equal(JSON.stringify(events[0][1].cells), before);
});

test("grades moves", () => {
  const analyzer = new Analyzer(4);
  // The big tiles are in order at the top, so moving down would tear them apart
  const losses = analyzer.losses(board([
    [10, 9, 8, 7],
    [3, 4, 5, 6],
    [2, 1, 0, 0],
    [0, 0, 0, 0]
  ]));
  assert.equal(losses[0], null);
  assert.equal(Math.min(losses[1], losses[2], losses[3]), 0);
  assert.equal(Analyzer.grade(losses[2]), "blunder");
  assert.deepEqual([0, 1, 10, 100].map(Analyzer.grade),
                   ["best", "good", "mistake", "blunder"]);
});

test("knows when the game is lost", () => {
  const stuck = board([[1, 2, 1, 2], [2, 1, 2, 1], [1, 2, 1, 2], [2, 1, 2, 1]]);
  assert.equal(new Analyzer(4).best(stuck, 2, 1), 0);
});

for (const gameSeed of [1, 2, 3]) {
  test(`reaches 2048 by itself (game ${gameSeed})`, () => {
    const game = createGame(gameSeed);
    const analyzer = new Analyzer(4);
    while (!game.over && !game.won) {
      game.move(analyzer.bestMove(analyzer.fromGrid(game.grid.cells)));
    }
    assert.ok(game.won);
  });
}
