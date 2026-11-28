// App-wide events between modules that shouldn't import each other (e.g. a report published -> email clients).
import { EventEmitter } from 'node:events';

export const appEvents = new EventEmitter();
