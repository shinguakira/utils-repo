import { Command } from 'commander';

/**
 * Create a pre-configured Commander program.
 * exitOverride() makes it throw CommanderError instead of calling process.exit(),
 * so test files can catch errors without killing the process.
 */
export function makeProgram(name, description) {
  const program = new Command(name);
  program
    .description(description)
    .showHelpAfterError()
    .exitOverride();
  return program;
}
