# Apple Health: локальная синхронизация одной ночи (опционально)

Это iPhone HealthKit, а не прямое Bluetooth-подключение к Apple Watch. Часы
должны уже передать измерения в приложение «Здоровье». Данные других источников
в Apple Health не выдаются за Apple Watch: сохраняется лишь грубый источник
`watch / other / unknown`, без имени устройства, UUID или bundle ID.

## Безопасное включение для отдельной физической QA-сборки

По умолчанию iOS/Android/macOS/Web продолжают работать без HealthKit. Базовое
разрешение night-recorder, обычный Info.plist и entitlement остаются неизменными.
В симуляторе реальный HealthKit запрос отключён даже при opt-in. Не включать
опциональный config в стандартной CI-сборке.

1. В отдельно согласованном локальном Xcode iOS target `xrapa-net_iOS` с
   идентификатором `net.xrapa.hrapanet` выбрать собственную команду и добавить
   только HealthKit capability. Проверить, что provisioning profile включает
   `com.apple.developer.healthkit = true`. Шаблон отдельного entitlement:
   `src-tauri/healthkit/HealthKit.entitlements`. Не заменять чужие entitlement
   и не добавлять clinical records/background delivery.
2. Перед сборкой использовать опциональный Tauri config
   `src-tauri/tauri.healthkit-qa.conf.json`, **в дополнение** к обычной generated
   security конфигурации, с сохранением строгой CSP. Он включает только
   два HealthKit IPC разрешения для `main` iOS и отдельный plist
   `healthkit/Info.ios.healthkit.plist`: read-purpose string и opt-in marker.
   Одного plist недостаточно: подпись и provisioning обязательны.
   При повторной генерации проекта Xcode проверить наличие capability и
   signed entitlement заново. Никаких изменений системного аккаунта автоматически.
3. Apple-таблица [Supported capabilities (iOS)](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)
   в проверенной HTML-строке HealthKit показывает YES для ADP, ADEP и Apple Developer
   (бесплатное соглашение). Это не гарантия конкретного подписанного профиля:
   проверить физическое устройство/команду. Не требуется покупать членство
   только на основании этой функции.

## Контракт и приватность

`healthKitAvailability()` проверяет доступность, не читая здоровье и не
показывая запрос. `syncHealthKitNight({startMs,endMs,confirmed:true,
includeBreathingDisturbances?:boolean})` вызывается **только** по явному нажатию
для выбранной завершённой ночи (макс. 24 часа, Unix epoch ms). Native читает
HR (уд/мин), SpO₂ (%), дыхание (вдох/мин), интервалы стадий сна и, отдельно по
выбору, Apple sleeping breathing disturbances (iOS18+, watchOS11+, исходная
quantity unit count без пересчёта). Для sleep intervals пересечение с границами
ночи помечается `clipped`; количественные samples требуют полного попадания.
Лимит 5000 образцов каждого типа; при превышении результат маркируется partial.
Модель не вычисляет AHI, не определяет риск и не получает Apple sleep-apnea
notifications. Показатель Apple не является количеством апноэ.

Отмена/фон/ошибка не сохраняют данные; нет observer queries, фоновой доставки,
HealthKit-записи, сетевого доступа или автоэкспорта. Результат
`empty_or_denied` не различает пустое окно и отказ чтения, согласно
[Apple authorization documentation](https://developer.apple.com/documentation/healthkit/authorizing-access-to-health-data).
Сохранение в дневник — отдельное действие текущего UI, локально, не в iCloud.
Результат `partial` означает неполную выборку, а не норму или болезнь.
При недоступности оставить существующий ручной JSON-импорт.

[HealthKit capability](https://developer.apple.com/documentation/Xcode/configuring-healthkit-access),
[Apple breathing disturbances identifier](https://developer.apple.com/documentation/healthkit/hkquantitytypeidentifier/applesleepingbreathingdisturbances),
[Apple Watch sleep apnea notifications](https://support.apple.com/en-euro/120031).

## Проверки

`node node_modules/tsx/dist/cli.mjs --test tests/apple-health.test.ts` —
синтетический bridge, consent/range, source, missingness, optional config.
Для реальной физической проверки отдельно согласовать разрешение одного
пользовательского ночного окна, удостовериться в entitlement, отмене,
повторном импорте без дублирования и сохранении существующих данных. Базовая
неподписанная CI-сборка не проверяет HealthKit provisioning.
