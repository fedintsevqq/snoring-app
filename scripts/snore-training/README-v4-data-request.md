# Данные для v4: что скачать и положить в workspace

## Статус доступа

Папки `training-data/dreamcatcher/` и `training-data/speech-ru-en/` в workspace отсутствуют. Я не скачивал и не синтезировал данные. Сеть sandbox разрешает только ограниченный список хостов; `huggingface.co` и Mozilla Data Collective в него не входят, поэтому аудиоархивы из этой среды скачать нельзя. Страница DreamCatcher видна, но доступ к самим файлам gated: перед скачиванием нужно принять условия и поделиться информацией аккаунта Hugging Face. Не отправляйте токены или пароли в чат.

## 1. DreamCatcher: snore и реальные ночные помехи

Откройте [THU-PI-Sensing/DreamCatcher на Hugging Face](https://huggingface.co/datasets/THU-PI-Sensing/DreamCatcher), примите условия доступа и скачайте **только audio-classification subset** — весь multimodal архив с IMU не нужен. Полный опубликованный набор указан как 40.3 GB. Нужны строки и соответствующие аудио только с метками:

- `snore` — positive; достаточно материала, чтобы после нарезки получить 2,000–3,000 уникальных окон длиной 0.975 s;
- `somniloquy` — отрицательные примеры речи во сне;
- `cough` — кашель/прочистка горла/сниффлинг;
- `noise` — шумы не-носителя и фон, включая доступные шумы постели/одеяла;
- `breathe` — рекомендуется добавить как трудный отрицательный класс, чтобы отделять обычное дыхание от храпа.

Сохраните локально в такой структуре (имена файлов аудио можно оставить исходными):

```text
training-data/dreamcatcher/
  README.md                         # версия, условия доступа, ссылка/commit если указан
  metadata/                         # исходная CSV/TSV/Parquet-таблица из релиза
  audio/                             # только WAV, на которые ссылается выбранная metadata
  manual-noise-tags.tsv              # если есть ручные пометки blanket/room rustle
```

**Не переименовывайте аудиофайлы и не удаляйте исходные строки метаданных.** Нужны поля dataset card `id`, `user_id`, `start_time`, `end_time`, `label`, `audio_data`; `motion_data` можно не скачивать. Приложите `pair_id`/`room_id`, если они есть в экспорте. В card указан уникальный `user_id` участника; используем его как ключ группировки (и, если доступен, более крупный room/pair key), а не WAV-имя. Аудио в card описано как dual-channel WAV, 24 kHz, 16-bit. Сами источники указывают CC BY 4.0; сохраняйте attribution и не добавляйте аудио в Git.

**Важно про одеяло:** в опубликованном списке меток нет отдельного `blanket_rustle`; это может входить в общий `noise`. Не будем автоматически объявлять весь `noise` шорохом одеяла. Если нужен именно этот шум, приложите небольшой `manual-noise-tags.tsv` с `id`, `user_id`, временными границами и вашей меткой (`blanket_rustle`, `room_noise`, etc.) либо сообщите, что достаточно общей категории `noise`.

## 2. Непрерывная речь RU/EN

Предпочтительный источник — текущий **Common Voice Spontaneous Speech v6.0** (ответы на открытые вопросы, а не короткие команды). Скачайте с Mozilla Data Collective и положите оригинальные архивы сюда:

```text
training-data/speech-ru-en/downloads/
  sps-corpus-6.0-2026-12-04-en.tar.gz
  sps-corpus-6.0-2026-12-04-ru.tar.gz
  cv-corpus-28.0-2026-12-04-ru.tar.gz
```

После распаковки сохраните для Spontaneous Speech **все** перечисленное ниже (не только TSV):

```text
sps-corpus-6.0-2026-12-04-en/
  README.md
  audios/
  ss-corpus-en.tsv
  ss-reported-audios-en.tsv
  ss-corpus-en.qa-summary.json
sps-corpus-6.0-2026-12-04-ru/
  README.md
  audios/
  ss-corpus-ru.tsv
  ss-reported-audios-ru.tsv
  ss-corpus-ru.qa-summary.json
```

Для дополнительного покрытия русских дикторов распакуйте из третьего архива:

```text
cv-corpus-28.0-2026-12-04/ru/
  README.md
  train.tsv
  dev.tsv
  test.tsv
  clips/                             # все MP3, на которые ссылаются выбранные строки
```

Common Voice RU Spontaneous v6 содержит только около 4.44 h от 22 пользователей и **0 записей в официальном train bucket**; поэтому одного этого источника недостаточно для разнообразного русского обучения. RU Scripted Speech v28 добавляет широкое speaker-покрытие (около 3,800 пользователей), но это чтение предложений, а не разговор; оставляем его дополнительным hard-speech proxy, не выдаём за sleep-talking. Английский Spontaneous v6 содержит около 19.63 h от 683 пользователей. Из исходных клипов будут выбраны непрерывные 5-секундные отрезки; речь RU/EN будет сбалансирована по окнам, а не по числу исходных файлов.

В metadata не удаляйте `client_id`, `audio_id`, `audio_file`/`path`, `duration_ms`, `transcription`, `split` и поля качества/голосования. `client_id` — непрозрачный hash диктора: используем только как grouping key для split, не пытаемся восстанавливать личность. Он должен оставаться одинаковым между train/dev/test и источниками, где совпадает. Common Voice запрещает идентифицировать дикторов и повторно размещать данные; аудио останется локальным и не попадёт в Git.

## Баланс, аугментации и split после загрузки

После получения файлов я проверю манифесты и длины, затем построю split по `DreamCatcher.user_id` и Common Voice `client_id` **до** нарезки, чтобы один участник не пересекал train/validation/test. В тест Speech FPR войдут только отложенные группы. Положительные 2,000–3,000 исходных окон будут аугментироваться только в train: random gain от −6 до +6 dB и тихий фон комнаты/`noise` из DreamCatcher; validation/test не аугментируются. Затем буду downsample/weight выбирать негативные окна до примерно 1:3–1:4 по фактическим обучающим окнам и заново рассчитывать class weights. Для отчёта раздельно покажу RU и EN FPR.

## Ссылки и ограничения источников

- DreamCatcher dataset card и условия доступа: [Hugging Face](https://huggingface.co/datasets/THU-PI-Sensing/DreamCatcher); официальный код/описание audio-classification subset: [thuhci/DreamCatcher](https://github.com/thuhci/DreamCatcher).
- Common Voice Spontaneous v6/v28 release announcement: [Mozilla Data Collective](https://community.mozilladatacollective.com/common-voice-v28/).
- Точные поля и archive naming для Common Voice: [cv-dataset documentation](https://github.com/common-voice/cv-dataset/tree/main/datasets/spontaneous-speech).
- Common Voice release metadata: `sps-corpus-6.0-2026-12-04.json` и `cv-corpus-28.0-2026-12-04.json` в [common-voice/cv-dataset](https://github.com/common-voice/cv-dataset).

После того как файлы окажутся по указанным путям (или будут загружены в workspace), продолжу с проверкой метаданных и обучением `approved-snore-head-v4.json`. Историческое описание выше фиксирует исходный запрос; текущий результат и обнаруженные ограничения ниже.

## Готовый потоковый загрузчик

Добавлен `scripts/snore-training/download_v4_data.py`. Он сохраняет ограниченные выборки в игнорируемый Git каталог `training-data/`, пишет JSONL с исходными ID, метками, speaker/participant ID, лицензией и source split и режет speech на 5-секундные окна. Перед запуском установите свежий `HF_TOKEN` локально; токен, ранее отправленный в чат, не используйте — отзовите его и создайте новый. Команды установки и запуска находятся в docstring скрипта. Не запускайте его из этой сессии: сеть sandbox не разрешает доступ к Hugging Face.

Ограничения fallback-источников: EN использует LibriSpeech (читаемая аудиокнига, не разговор); RU пытается использовать `bond005/rulibrispeech` и намеренно останавливается, если не удаётся извлечь стабильный speaker ID из metadata/path. Для RU также выставлено `rightsCleared: false`, пока лицензия источника не проверена; существующий trainer правильно откажется обучаться на такой строке. Этот fallback не заменяет желательные Common Voice Spontaneous клипы и сам по себе не подтверждает нужное покрытие разнообразной речи во сне. Не следует объявлять его полноценным RU/EN conversational-speech тестом.
