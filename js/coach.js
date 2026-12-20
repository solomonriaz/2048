// Looks a few moves ahead to judge moves, like a chess engine does.
// Boards are flat arrays of exponents (0 for empty, 11 for 2048), indexed by
// x * size + y.
function Analyzer(size) {
  this.size  = size;
  this.lines = {}; // Results for single lines, which repeat all the time

  // The cells of every line, starting at the edge the tiles move towards
  this.paths = [0, 1, 2, 3].map(function (direction) {
    var paths = [];

    for (var i = 0; i < size; i++) {
      var path = [];

      for (var j = 0; j < size; j++) {
        var k = direction === 1 || direction === 2 ? size - 1 - j : j;
        path.push(direction % 2 ? k * size + i : i * size + k);
      }
      paths.push(path);
    }

    return paths;
  });
}

// What it is worth to have one more empty cell. Values are given in this unit.
Analyzer.EMPTY_CELL = 270;

// Spawns that are less likely than this are not worth looking at
Analyzer.MIN_PROBABILITY = 0.01;

Analyzer.prototype.fromGrid = function (cells) {
  var board = [];

  cells.forEach(function (column) {
    column.forEach(function (tile) {
      board.push(tile ? Math.round(Math.log(tile.value) / Math.LN2) : 0);
    });
  });

  return board;
};

Analyzer.prototype.analyzeLine = function (line) {
  var key = 0;
  for (var i = 0; i < line.length; i++) key = key * 32 + line[i];

  return this.lines[key] || (this.lines[key] = {
    moved: this.slideLine(line),
    value: this.evaluateLine(line)
  });
};

// Move all tiles to the start, or return null if none can move
Analyzer.prototype.slideLine = function (line) {
  var result = [];
  var merged = false; // A tile can only merge once

  line.forEach(function (tile) {
    if (!tile) return;

    if (!merged && result[result.length - 1] === tile) {
      result[result.length - 1]++;
      merged = true;
    } else {
      result.push(tile);
      merged = false;
    }
  });

  while (result.length < line.length) result.push(0);

  return result.some(function (tile, i) { return tile !== line[i]; }) ?
    result : null;
};

// The weights are from https://github.com/nneonneo/2048-ai, which found them by
// playing a huge number of games
Analyzer.prototype.evaluateLine = function (line) {
  var empty = 0, merges = 0, sum = 0, rising = 0, falling = 0;

  for (var i = 0; i < line.length; i++) {
    if (!line[i]) empty++;
    sum += Math.pow(line[i], 3.5);

    if (i > 0) {
      var step = Math.pow(line[i], 4) - Math.pow(line[i - 1], 4);
      if (step > 0) rising += step; else falling -= step;
      if (line[i] && line[i] === line[i - 1]) merges++;
    }
  }

  // The constant makes every living board better than a lost one
  return 200000 + Analyzer.EMPTY_CELL * empty + 700 * merges -
         47 * Math.min(rising, falling) - 11 * sum;
};

Analyzer.prototype.evaluate = function (board) {
  var total = 0;

  for (var direction = 0; direction < 4; direction += 3) { // Both axes
    for (var i = 0; i < this.size; i++) {
      var line = this.paths[direction][i].map(function (c) { return board[c]; });
      total += this.analyzeLine(line).value;
    }
  }

  return total;
};

// The board after a move, or null if the move is not possible
Analyzer.prototype.move = function (board, direction) {
  var result = null;

  this.paths[direction].forEach(function (path) {
    var line = path.map(function (c) { return board[c]; });
    var moved = this.analyzeLine(line).moved;

    if (moved) {
      result = result || board.slice();
      path.forEach(function (cell, i) { result[cell] = moved[i]; });
    }
  }, this);

  return result;
};

// The average value over all tiles that may appear, if we play on perfectly
Analyzer.prototype.expect = function (board, depth, probability) {
  if (depth === 0 || probability < Analyzer.MIN_PROBABILITY) {
    return this.evaluate(board);
  }

  var empty = [];
  board.forEach(function (tile, i) { if (!tile) empty.push(i); });

  var total = 0;
  [[1, 0.9], [2, 0.1]].forEach(function (spawn) {
    empty.forEach(function (cell) {
      var chance = spawn[1] / empty.length;
      var next = board.slice();
      next[cell] = spawn[0];
      total += chance * this.best(next, depth - 1, probability * chance);
    }, this);
  }, this);

  return total;
};

Analyzer.prototype.best = function (board, depth, probability) {
  var best = 0; // No possible move, the game is lost

  for (var direction = 0; direction < 4; direction++) {
    var next = this.move(board, direction);
    if (next) best = Math.max(best, this.expect(next, depth, probability));
  }

  return best;
};

// For every direction, how much worse it is than the best one, in empty cells.
// Impossible moves are null.
Analyzer.prototype.losses = function (board) {
  var values = [0, 1, 2, 3].map(function (direction) {
    var next = this.move(board, direction);
    return next && this.expect(next, 2, 1);
  }, this);
  var best = Math.max.apply(null, values);

  return values.map(function (value) {
    return value === null ? null : (best - value) / Analyzer.EMPTY_CELL;
  });
};

Analyzer.prototype.bestMove = function (board) {
  return this.losses(board).indexOf(0);
};

Analyzer.grade = function (loss) {
  if (loss < 0.5) return "best";
  if (loss < 4)   return "good";
  if (loss < 20)  return "mistake";
  return "blunder";
};

// Shows the judgement of the analyzer next to the game
function Coach(game) {
  this.game     = game;
  this.analyzer = new Analyzer(game.size);

  this.message        = document.querySelector(".coach-message");
  this.accuracy       = document.querySelector(".coach-accuracy");
  this.autoplayButton = document.querySelector(".coach-autoplay");

  game.inputManager.on("moved", this.review.bind(this));
  game.inputManager.on("restart", this.reset.bind(this));
  document.querySelector(".coach-hint")
    .addEventListener("click", this.hint.bind(this));
  this.autoplayButton
    .addEventListener("click", this.toggleAutoplay.bind(this));

  this.reset();
}

Coach.DIRECTIONS = ["up", "right", "down", "left"];

Coach.prototype.reset = function () {
  this.moves = 0;
  this.total = 0;
  this.stopAutoplay();
  this.show("", "Make a move and I will grade it.");
  this.accuracy.textContent = "";
};

Coach.prototype.show = function (grade, text) {
  this.message.setAttribute("class", "coach-message " + grade);
  this.message.textContent = text;
};

// Grade a move of the player
Coach.prototype.review = function (move) {
  if (this.playing) return;

  var losses = this.analyzer.losses(this.analyzer.fromGrid(move.cells));
  var loss   = losses[move.direction];
  var grade  = Analyzer.grade(loss);
  var text   = {
    best:    "Best move!",
    good:    "Good move.",
    mistake: "Mistake.",
    blunder: "Blunder!"
  }[grade];

  if (grade === "mistake" || grade === "blunder") {
    text += " Better was " + Coach.DIRECTIONS[losses.indexOf(0)] + ".";
  }

  this.moves++;
  this.total += 100 * Math.exp(-loss / 10);
  this.show(grade, text);
  this.accuracy.textContent =
    "Accuracy " + Math.round(this.total / this.moves) + "%";
};

Coach.prototype.bestMove = function () {
  return this.analyzer.bestMove(this.analyzer.fromGrid(this.game.grid.cells));
};

Coach.prototype.hint = function () {
  if (this.game.isGameTerminated()) return;
  this.show("", "Try " + Coach.DIRECTIONS[this.bestMove()] + ".");
};

Coach.prototype.toggleAutoplay = function () {
  if (this.playing) {
    this.stopAutoplay();
    this.show("", "Your turn.");
  } else {
    this.autoplayButton.textContent = "Stop";
    this.show("", "Watch and learn.");
    this.autoplay();
  }
};

Coach.prototype.stopAutoplay = function () {
  clearTimeout(this.timeout);
  this.playing = false;
  this.autoplayButton.textContent = "Autoplay";
};

Coach.prototype.autoplay = function () {
  if (this.game.isGameTerminated()) return this.stopAutoplay();

  this.playing = true;
  this.game.move(this.bestMove());
  this.timeout = setTimeout(this.autoplay.bind(this), 120);
};
