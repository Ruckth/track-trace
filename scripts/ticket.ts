#!/usr/bin/env node
import { ticketMain } from "./ticket/main";

const { stdout, stderr, exitCode } = await ticketMain(process.argv.slice(2));
if (stdout) process.stdout.write(stdout);
if (stderr) process.stderr.write(stderr);
process.exitCode = exitCode;
