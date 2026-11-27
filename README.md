# ✂ Střih AI

Střih videa podle textu – jako Descript, ale **offline a zdarma**. Řeč se přepíše přímo v počítači (whisper.cpp), stříháš mazáním slov v textu.

- offline přepis řeči (čeština, slovenština, angličtina a další), slova s přesnými časy
- střih mazáním slov, oprava textu dvojklikem, zpět / znovu
- AI nástroje: vystřihnout vatu (ehm, hm, ééé), opakovaná slova, zkrátit dlouhé pauzy, oříznout ticho
- **AI střih:** oprava přepisu podle kontextu, shrnutí a nejlepší momenty, hrubý střih z více záběrů, 3 varianty shortformu (hook, titulky, 9:16) – offline (llama.cpp, Qwen 2.5 / Gemma 2) nebo přes Claude
- export střihu s vypálenými titulky (3 styly), formáty 9:16 / 1:1 / 4:5, punch-in, jump cuts
- víc záběrů v jednom projektu
- časová osa s průběhem zvuku, vystřižení úseku i bez řeči
- export: video MP4, zvuk M4A/WAV, titulky SRT/VTT, přepis, EDL pro Premiere a DaVinci
- Mac (Apple Silicon i Intel) a Windows

Stažení: [Releases](https://github.com/antoninfeldek-bot/Strih-AI/releases/latest) · Návod: [NAVOD.md](NAVOD.md)

Přepis: [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT), modely Whisper od OpenAI (MIT). Offline AI: [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT), Qwen 2.5 7B (Apache-2.0), Gemma 2 9B (Gemma licence). Fonty Anton a Montserrat (OFL). Video: FFmpeg.
