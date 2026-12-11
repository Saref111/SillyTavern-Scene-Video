// Making an appearance card (a character sheet): drawn from an LLM-written description by the provider
// chosen in the cards popup (SillyTavern's Image Generation, WaveSpeed, OpenRouter or a ComfyUI workflow),
// or taken as is from a file or the avatar.

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CardProvider } from '../defaults';
import { CARD_DEFAULT_UNDERWEAR, CARD_NOTES_INSTRUCTION, CARD_NUDITY, CARD_OUTFIT_RULES, CARD_UNDERWEAR, CARD_PROMPT_INSTRUCTION, CARD_PROMPT_VERSION, cardPixels, sheetFromPicturePrompt, sheetFromTextPrompt } from '../defaults';
import { generateCardImage, generateComfyImage, generateOpenRouterCardImage, parseExtra } from '../backends';
import { ctx } from '../core/context';
import { settings } from '../core/settings';
import { cleanText, truncate } from '../core/text';
import { cleanLlmOutput } from '../prompt/format';
import { callLlm } from '../prompt/llm';
import type { Person } from './people';
import { getReference, setCard, setReference } from './store';

const CARD_FOLDER = 'scene-video-cards';

/** Recent messages, so the LLM can find details about an extra person of the story. */
function recentStory(count = 8): string {
    const chat = ctx().chat ?? [];
    return chat.slice(-count).filter((m: any) => !m.is_system).map((m: any) => `${m.name}: ${truncate(cleanText(m.mes), 1200)}`).join('\n\n');
}

/**
 * Asks the LLM how the person looks. With a reference picture it writes only notes (build, outfit, hidden
 * features), since words about the face would compete with the picture.
 */
export async function writeCardPrompt(person: Person, fromReference = false): Promise<string> {
    const description = truncate(cleanText(person.description), 3000);
    let task: string;
    if (person.kind === 'extra') {
        task = `[Person: ${person.name}]\n${description || 'No description given: take the appearance from the story below, and invent nothing that contradicts it.'}\n\n[Recent story, for details about ${person.name}]\n${recentStory()}`;
    } else {
        task = `[Person description]\n${description || 'No description. Draw an ordinary adult.'}`;
    }
    const s = settings();
    const instruction = (fromReference ? CARD_NOTES_INSTRUCTION : CARD_PROMPT_INSTRUCTION).replace('{{outfit}}', CARD_OUTFIT_RULES[s.cardOutfit] ?? CARD_OUTFIT_RULES.underwear);
    const raw = await callLlm(s, instruction, `${task}\n\nWrite the ${fromReference ? 'notes' : 'description'} now.`, 400);
    const text = cleanText(cleanLlmOutput(raw)).replace(/^["'«]|["'»]$/g, '').trim();
    if (!text) throw new Error('The LLM returned an empty description.');
    return s.cardOutfit === 'nude' ? withNudity(text) : withUnderwear(text);
}

/** A nude card: sentences about clothing are dropped and "fully nude, barefoot" is added if missing. */
export function withNudity(description: string): string {
    const sentences = description.match(/[^.!?]+[.!?]*/g) ?? [description];
    let text = sentences.filter(s => !CARD_UNDERWEAR.test(s) && !/\b(dressed|outfit|clothes|clothing|shirt|t-shirt|top|blouse|sweater|hoodie|jacket|coat|jeans|pants|trousers|shorts|dress|skirt|socks|shoes|sneakers|boots|heels)\b/i.test(s)).join('').trim();
    if (!CARD_NUDITY.test(text)) text = `${text} Fully nude, barefoot.`.trim();
    return text;
}

/** The card always shows underwear: sentences about nudity are dropped and default underwear is added if none is named. */
export function withUnderwear(description: string): string {
    const sentences = description.match(/[^.!?]+[.!?]*/g) ?? [description];
    let text = sentences.filter(s => !CARD_NUDITY.test(s)).join('').trim();
    if (!CARD_UNDERWEAR.test(text)) {
        const man = /\b(man|male|boy|guy|he)\b/i.test(text) && !/\b(woman|female|girl|she)\b/i.test(text);
        text = `${text} ${man ? CARD_DEFAULT_UNDERWEAR.man : CARD_DEFAULT_UNDERWEAR.woman}`.trim();
    }
    return text;
}

/**
 * Lets the user edit the image prompt; null when cancelled. With a reference picture the notes may be left
 * empty: the sheet is then drawn from the picture alone.
 */
export async function confirmCardPrompt(person: Person, prompt: string, fromReference = false): Promise<string | null> {
    const c = ctx();
    const hint = fromReference
        ? 'Notes for drawing from the reference picture: only what the picture doesn\'t show (build, outfit on the card, piercings, tattoos). The face comes from the picture. Leave empty to draw from the picture alone.'
        : 'How the person looks. The character sheet layout is added automatically. Edit it if needed.';
    const value = await c.Popup.show.input(`Appearance card: ${person.name}`, hint, prompt, { rows: 8, wide: true, okButton: 'Draw' });
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text || (fromReference ? '' : null);
}

async function saveImage(base64: string, format: string, person: Person, suffix = ''): Promise<string> {
    const c = ctx();
    const res = await fetch('/api/images/upload', {
        method: 'POST',
        headers: c.getRequestHeaders(),
        body: JSON.stringify({
            image: base64,
            format: format || 'png',
            ch_name: CARD_FOLDER,
            filename: `${person.name}${suffix ? `_${suffix}` : ''}_${c.humanizedDateTime()}`.replace(/[^\w-]+/g, '_'),
        }),
    });
    if (!res.ok) throw new Error(`Saving the card failed: ${await res.text()}`);
    return (await res.json()).path;
}

async function blobToBase64(blob: Blob): Promise<{ data: string; format: string }> {
    const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
    const [head, data] = dataUrl.split(',');
    const format = (head.match(/image\/(\w+)/)?.[1] ?? 'png').replace('jpeg', 'jpg');
    return { data, format };
}

export async function imageToBase64(url: string): Promise<{ data: string; format: string }> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not read the picture ${url}: ${res.status}`);
    return blobToBase64(await res.blob());
}

/** Warns when an image model ignored the wide size, since a square sheet crowds the views. */
async function checkShape(url: string) {
    const img = new Image();
    img.src = url;
    try {
        await img.decode();
    } catch {
        return;
    }
    const [w, h] = settings().cardAspect.split(':').map(Number);
    if (img.naturalWidth < img.naturalHeight * Math.max(1.2, (w / h) * 0.8)) {
        toastr.warning(`The picture is ${img.naturalWidth}×${img.naturalHeight}, not the ${settings().cardAspect} shape: this model or source ignored it. The views may be crowded; another model or source may work better.`, 'Scene Video', { timeOut: 15000 });
    }
}

export const CARD_PROVIDERS: Record<CardProvider, string> = {
    st: 'SillyTavern Image Generation',
    wavespeed: 'WaveSpeed',
    openrouter: 'OpenRouter',
    comfy: 'ComfyUI',
};

/** The model (or ComfyUI workflow) the provider draws with; SillyTavern uses its own settings. */
export function cardModel(provider: CardProvider = settings().cardProvider): string {
    const s = settings();
    switch (provider) {
        case 'wavespeed': return s.cardImageModel;
        case 'openrouter': return s.cardOpenRouterModel;
        case 'comfy': return s.cardComfyWorkflow;
        default: return '';
    }
}

/** OpenRouter takes an aspect ratio from a fixed list (image_config.aspect_ratio). */
const OPENROUTER_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];

function closestRatio(aspect: string, options: string[]): string {
    const value = (r: string) => { const [w, h] = r.split(':').map(Number); return w / h; };
    const target = value(aspect) || 16 / 9;
    return [...options].sort((a, b) => Math.abs(value(a) - target) - Math.abs(value(b) - target))[0];
}

/** SillyTavern's Image Generation extension with its current source; returns the picture's path. */
async function drawSillyTavern(prompt: string): Promise<string> {
    const command = ctx().SlashCommandParser?.commands?.imagine;
    if (!command) throw new Error('Enable SillyTavern\'s Image Generation extension to draw cards with it.');
    const s = settings();
    const { width, height } = cardPixels(s.cardAspect, s.cardResolution);
    // Calling the command directly avoids slash-command parsing of the prompt text.
    const url = await command.callback({ quiet: 'true', gallery: 'false', width: String(width), height: String(height) }, prompt);
    if (!url) throw new Error('Image Generation returned no picture. Check its settings.');
    return String(url);
}

/** The extra request parameters for the provider's card requests (e.g. LoRAs), from the cards popup. */
function cardExtra(provider: CardProvider): Record<string, unknown> {
    return parseExtra(settings().cardExtra[provider] ?? '', `Extra params for ${CARD_PROVIDERS[provider]} cards`);
}

/** Draws the sheet from the person's reference picture (WaveSpeed edit model or OpenRouter); returns the saved path. */
async function drawFromReference(person: Person, description: string, reference: string): Promise<string> {
    const s = settings();
    const provider = s.cardProvider;
    if (provider !== 'wavespeed' && provider !== 'openrouter') {
        throw new Error(`${CARD_PROVIDERS[provider]} can't draw from a reference picture. Choose WaveSpeed or OpenRouter, or remove the reference of ${person.name}.`);
    }
    const model = provider === 'wavespeed' ? s.cardEditModel : s.cardOpenRouterModel;
    if (!model) throw new Error('Choose a model for drawing from a reference in the cards popup.');
    const picture = await imageToBase64(reference);
    const prompt = sheetFromPicturePrompt(description, model);
    const image = provider === 'wavespeed'
        // The extra params (LoRAs) belong to the text-to-image model, not to WaveSpeed's image-to-image model.
        ? await generateCardImage(prompt, model, s.cardAspect, s.cardResolution, [picture])
        : await generateOpenRouterCardImage(prompt, model, closestRatio(s.cardAspect, OPENROUTER_RATIOS), [picture], cardExtra(provider));
    return saveImage(image.data, image.format, person);
}

/** Saves a picture from the user's computer as the person's reference for drawing. */
export async function referenceFromFile(person: Person, file: File) {
    const image = await blobToBase64(file);
    setReference(person.key, await saveImage(image.data, image.format, person, 'ref'));
}

/**
 * Draws the person's character sheet with the chosen provider and saves it as the card: from the reference
 * picture when there is one (the description adds the build and underwear), otherwise from the description.
 */
export async function drawCard(person: Person, description: string) {
    const s = settings();
    const reference = getReference(person.key);
    if (reference) {
        // Empty notes: the picture alone, with only the outfit of the card.
        const notes = description || (s.cardOutfit === 'nude' ? 'Fully nude, barefoot.' : 'In plain underwear, barefoot.');
        const url = await drawFromReference(person, notes, reference);
        setCard(person.key, { image: url, prompt: description, promptVersion: CARD_PROMPT_VERSION, outfit: s.cardOutfit, fromReference: true });
        await checkShape(url);
        return;
    }
    const provider = s.cardProvider;
    const model = cardModel(provider);
    if (provider !== 'st' && !model) throw new Error(`Choose a ${provider === 'comfy' ? 'workflow' : 'model'} for ${CARD_PROVIDERS[provider]} in the cards popup.`);
    const prompt = sheetFromTextPrompt(description, model);
    let url: string;
    if (provider === 'st') {
        url = await drawSillyTavern(prompt);
    } else {
        const { width, height } = cardPixels(s.cardAspect, s.cardResolution);
        const image = provider === 'wavespeed'
            ? await generateCardImage(prompt, model, s.cardAspect, s.cardResolution, undefined, cardExtra(provider))
            : provider === 'openrouter'
                ? await generateOpenRouterCardImage(prompt, model, closestRatio(s.cardAspect, OPENROUTER_RATIOS), [], cardExtra(provider))
                : await generateComfyImage(prompt, model, s.comfyUrl, width, height);
        url = await saveImage(image.data, image.format, person);
    }
    setCard(person.key, { image: url, prompt: description, promptVersion: CARD_PROMPT_VERSION, outfit: s.cardOutfit });
    await checkShape(url);
}

export async function cardFromFile(person: Person, file: File) {
    const image = await blobToBase64(file);
    setCard(person.key, { image: await saveImage(image.data, image.format, person) });
}

export async function cardFromAvatar(person: Person) {
    const image = await imageToBase64(person.avatarUrl);
    setCard(person.key, { image: await saveImage(image.data, image.format, person) });
}
