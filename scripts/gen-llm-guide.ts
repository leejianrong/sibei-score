import { writeFileSync } from 'node:fs';
import { renderOperationGuide } from '@sibei/api';

writeFileSync(new URL('../docs/llm-guide.md', import.meta.url), renderOperationGuide());
