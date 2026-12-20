// Wait till the browser is ready to render the game (avoids glitches)
window.requestAnimationFrame(function () {
  new Coach(new GameManager(4, KeyboardInputManager, HTMLActuator,
                            LocalStorageManager));
});
