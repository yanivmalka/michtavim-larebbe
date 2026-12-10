import { config } from './config.js';
import { createApp } from './app.js';
import { flushLengths } from './igrot/lengths.js';
import { discoverModels } from './ai/gemini.js';

createApp().listen(config.port, () => {
  console.log(`מכתבים לרבי – http://localhost:${config.port}`);
  // which Gemini models the key can use: missing ones are skipped before a user meets a "model not found"
  discoverModels();
  setInterval(discoverModels, 12 * 3600e3).unref();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { flushLengths(); process.exit(0); });
}
