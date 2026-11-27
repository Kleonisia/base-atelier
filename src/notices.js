"use strict";

const { Notice } = require("obsidian");

class AtelierError extends Error {}

function reportError(error, fallback = "Не удалось выполнить действие.") {
  const message = error instanceof AtelierError ? error.message : fallback;
  new Notice("Base Atelier: " + message);
}

module.exports = { AtelierError, reportError };
