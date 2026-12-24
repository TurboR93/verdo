import { env } from 'cloudflare:workers';
import { config } from '../config.js';
import { embedWith } from './embedWith.js';

export const embed = (texts) => embedWith(env.AI, config.embeddingModel, texts);

export const embedOne = async (text) => (await embed([text]))[0];
