import Anthropic from '@anthropic-ai/sdk';

let client;

/** Client Claude condiviso. Legge ANTHROPIC_API_KEY dall'ambiente. */
export const getClient = () => (client ??= new Anthropic());

export { Anthropic };
