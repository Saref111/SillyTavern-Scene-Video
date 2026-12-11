// Shared types for settings, backends, cameras and sound.

export type BackendId = 'openrouter' | 'wavespeed' | 'comfy';

/** How the LLM formats the video prompt. `auto` picks `minimax-h3` for H3 models. */
export type PromptFormat = 'auto' | 'generic' | 'minimax-h3';

export interface BackendConfig {
    model: string;
    resolution: string;
    /** JSON object merged into the request body; `null` values remove a field. */
    extra: string;
}

/** single: one continuous shot; multi: several shots joined by cuts; auto: the LLM decides. */
export type ShotMode = 'single' | 'multi' | 'auto';

/** Who or what records the clip. */
export type CameraMode = 'bystander' | 'pov' | 'selfie' | 'cctv' | 'cinematic';

/** What the clip sounds like. */
export type AudioMode = 'full' | 'dialogue' | 'ambient' | 'none';

export type Aspect = '9:16' | '16:9' | '1:1' | '3:4' | '4:3';

/** Aspect ratio, style and negative prompt, kept separately for each camera mode. */
export interface Look {
    aspect: Aspect;
    style: string;
    negative: string;
}

export interface SceneVideoSettings {
    promptsVersion?: number;
    enabled: boolean;
    autoGenerate: boolean;
    confirmPrompt: boolean;
    /** Show a popup with the per-clip settings before each generation. */
    preflight: boolean;
    backend: BackendId;
    backends: Record<'openrouter' | 'wavespeed', BackendConfig>;
    seconds: number;
    shotMode: ShotMode;
    cameraMode: CameraMode;
    audioMode: AudioMode;
    comfyUrl: string;
    comfyWorkflow: string;
    comfyFps: number;
    contextMessages: number;
    responseLength: number;
    /** Connection profile id for writing prompts; empty means the current chat connection. */
    promptProfile: string;
    /** Plan the clip in a first LLM call, then write the prompt from the plan. */
    twoStep: boolean;
    promptFormat: PromptFormat;
    /** Instruction for the generic format. */
    systemPrompt: string;
    /** Instruction for the MiniMax H3 structured format. */
    systemPromptH3: string;
    looks: Record<CameraMode, Look>;
    /** Send appearance cards of the people on screen to the video model as reference pictures. */
    useCards: boolean;
    /** Appearance cards by owner: "char:<avatar file>" or "persona:<avatar file>". */
    cards: Record<string, AppearanceCard>;
    /** WaveSpeed text-to-image model used to draw cards. */
    cardImageModel: string;
    /** Who draws cards: SillyTavern's Image Generation, WaveSpeed, OpenRouter or a ComfyUI workflow. */
    cardProvider: CardProvider;
    /** WaveSpeed image-to-image model for cards drawn from a reference picture. */
    cardEditModel: string;
    /** Reference pictures for drawing cards, by card key (an image path or the avatar URL). */
    cardRefs: Record<string, string>;
    /** OpenRouter image model for cards. */
    cardOpenRouterModel: string;
    /** ComfyUI image workflow for cards (from SillyTavern's workflows). */
    cardComfyWorkflow: string;
    /** Extra request parameters (a JSON object, e.g. LoRAs) for drawing cards, per provider. */
    cardExtra: Partial<Record<CardProvider, string>>;
    /** What the person wears on a card: underwear, or nothing so the video model never copies clothes. */
    cardOutfit: CardOutfit;
    /** Card picture shape, e.g. "16:9", and resolution tier ("1k", "1.5k", "2k"). */
    cardAspect: string;
    cardResolution: string;
    /** People of a story who aren't SillyTavern characters, by "char:<avatar>" or "group:<id>". */
    extraPeople: Record<string, ExtraPerson[]>;
}

export type CardProvider = 'st' | 'wavespeed' | 'openrouter' | 'comfy';
export type CardOutfit = 'underwear' | 'nude';

/** Someone in the scene who isn't a SillyTavern character, e.g. a friend or a stranger from the story. */
export interface ExtraPerson {
    id: string;
    name: string;
    /** Appearance in words; the LLM draws the card from it. */
    description: string;
}

/** A reference picture that keeps a person's face and body the same across clips. */
export interface AppearanceCard {
    /** Path of the saved image, e.g. "user/images/scene-video-cards/kelsey.png". */
    image: string;
    /** The image prompt the card was drawn from, if it was generated. */
    prompt?: string;
    /** CARD_PROMPT_VERSION the prompt was written for; older prompts are written again. */
    promptVersion?: number;
    /** The outfit the description was written for. */
    outfit?: CardOutfit;
    /** The description was written as notes for a reference picture (body, outfit, hidden features only). */
    fromReference?: boolean;
}
