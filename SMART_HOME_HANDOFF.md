# AIX Smart Home - handoff для переноса проекта

Дата подготовки: 2026-06-03  
Рабочая папка проекта: `C:\rob\gar`  
Текущий рабочий URL фронтенда: `http://127.0.0.1:5181/`  
Backend API: `http://127.0.0.1:3001`

## 1. Что это за проект

Это локальное React + Three.js + Express приложение для управления smart-home устройствами на 3D-модели квартиры/здания.

Основные задачи приложения:

- показывать 3D-модель помещения;
- отображать над приборами круглые маркеры статуса;
- включать/выключать Shelly-розетки;
- показывать реальную статистику энергопотребления с Shelly;
- подключать термостат через Shelly BLU Gateway;
- показывать модальные окна управления розеткой и термостатом;
- иметь отдельный dashboard в стиле Smart Home;
- иметь отдельный экран Steckdosen/Geraete для списка устройств и привязки маркеров к 3D-объектам.

## 2. Стек

Frontend:

- React 18
- Vite
- Three.js
- FBXLoader / GLTFLoader / OBJLoader / MTLLoader
- CSS без отдельной UI-библиотеки

Backend:

- Node.js
- Express 5
- встроенный `fetch`
- JSON-файл для истории энергопотребления

Команды из `package.json`:

```bash
npm run dev
npm run dev:client
npm run dev:server
npm run build
npm run start
```

Важно: `npm run build` сейчас проходит.

## 3. Порты и запуск

Обычный Vite стартует с `5173`, но в этой разработке был конфликт: на `5173` иногда открыт другой проект `AixLand` из другой папки.

Для этого проекта фактически использовался:

- frontend: `http://127.0.0.1:5181/`
- backend: `http://127.0.0.1:3001`

Перед работой в новом чате обязательно проверить, какой процесс слушает порт:

```powershell
Get-NetTCPConnection -LocalPort 5173,5181,3001 -ErrorAction SilentlyContinue |
  Select LocalAddress,LocalPort,State,OwningProcess
```

Если пользователь говорит "открылся другой проект", почти наверняка открыт `5173`, а нужен `5181` или актуальный порт Vite из консоли.

## 4. Главные файлы

Frontend:

- `C:\rob\gar\src\App.jsx` - почти вся логика приложения, экраны, Three.js viewer, модалки, API-вызовы.
- `C:\rob\gar\src\styles.css` - все стили.
- `C:\rob\gar\public\models\full2-building\full.fbx` - текущая основная модель.
- `C:\rob\gar\public\models\full2-building\textures\` - текстуры для модели.
- `C:\rob\gar\public\assets\aix-home-logo.png` - логотип.

Backend:

- `C:\rob\gar\server\index.js` - Express API, Shelly, погода, термостат, история энергии.
- `C:\rob\gar\server\shellyDevices.js` - конфиг Shelly-розеток.
- `C:\rob\gar\server\shellyGateways.js` - конфиг Shelly BLU Gateway.
- `C:\rob\gar\server\energyHistory.js` - запись и агрегация реальной истории энергии.
- `C:\rob\gar\server\data\energy-history.json` - создается автоматически, хранит историю.

## 5. Текущая 3D-модель

По умолчанию используется:

```js
const defaultModelUrl = '/models/full2-building/full.fbx'
```

Папка модели:

```text
public/models/full2-building/
  full.fbx
  textures/
```

Текстуры нужны. Если перенести только `full.fbx` без `textures`, модель будет выглядеть хуже или с потерей материалов.

Важное по 3D:

- пользователь просил убрать "полоски" на стенах: в коде есть сглаживание/очистка normal/bump/displacement для wall-like материалов;
- сетка должна быть под моделью;
- камера должна держать модель в центре;
- маркеры должны быть поверх объектов, но не должны хаотично прыгать;
- ранее были проблемы с мерцанием модели и черными кадрами, поэтому любые изменения Three.js нужно проверять в браузере.

## 6. Устройства Shelly

Файл: `server/shellyDevices.js`

Текущие реальные розетки:

```js
export const shellyGeraete = [
  {
    id: 'TV',
    modelName: 'socket002',
    name: 'Shelly Plug S Gen3 - TV',
    ip: '192.168.212.183',
  },
  {
    id: 'kettle',
    modelName: 'socket',
    name: 'Shelly Plug S Gen3 - Wasserkocher',
    ip: '192.168.212.64',
  },
]
```

Важно:

- `id` - backend id устройства.
- `modelName` - имя/ID объекта в 3D-модели, к которому привязана розетка.
- `ip` - локальный IP Shelly в Wi-Fi сети.
- Управление идет напрямую по локальному API Shelly, без облака.

Frontend также имеет дефолтные привязки:

```js
const defaultDeviceBindings = {
  socket002: '192.168.212.183',
  socket: '192.168.212.64',
  socket007: '',
}
```

Не путать:

- `socket002` - модельный объект;
- `192.168.212.183` - реальная Shelly-розетка;
- `TV` - backend id.

## 7. Термостат

Файл: `server/shellyGateways.js`

Текущий gateway:

```js
export const shellyGateways = [
  {
    id: 'radiator-gateway',
    name: 'Shelly BLU Gateway Gen3',
    ip: '192.168.212.163',
  },
]
```

Термостат подключается не как обычная Wi-Fi розетка, а через Shelly BLU Gateway/Bluetooth gateway.

Backend endpoints:

- `GET /api/thermostats/gateways`
- `POST /api/thermostats/gateways/:id/discover`
- `GET /api/thermostats/gateways/:gatewayId/trv/:trvId/status`
- `POST /api/thermostats/gateways/:gatewayId/trv/:trvId/target`

Важное поведение:

- Был баг: при изменении температуры ползунок дергался назад, потом возвращался.
- Решение: frontend держит локальный pending target и не перетирает UI старым значением, пока gateway не подтвердит новое.
- В `App.jsx` есть `pendingThermostatTargetsRef`, `rememberPendingThermostatTarget`, `applyPendingThermostatTargets`.
- Не ломать это без проверки, иначе дергание вернется.

## 8. Backend API

Shelly:

- `GET /api/shelly/devices`
- `GET /api/shelly/devices/:id/status`
- `POST /api/shelly/devices/:id/switch`

Energy:

- `GET /api/energy/history?range=hour|day|week|month&deviceId=all|TV&metric=watts|energy|voltage|temperature`
- `GET /api/energy/summary`

Weather:

- `GET /api/weather?lat=...&lon=...`

Thermostat:

- см. раздел выше.

## 9. История энергопотребления

Файл логики: `server/energyHistory.js`

История хранится в:

```text
server/data/energy-history.json
```

Как работает:

- backend опрашивает Shelly каждые 10 секунд;
- также `/api/shelly/devices` записывает реальные samples;
- история хранит только реальные данные Shelly;
- демо-приборы без Shelly не должны рисовать фейковые графики;
- retention: последние 30 дней;
- минимум между sample: 9000 ms;
- запись атомарная через `.tmp` и rename.

Sample содержит:

```json
{
  "deviceId": "TV",
  "timestamp": "2026-05-26T13:48:00.000Z",
  "watts": 23,
  "voltage": 230,
  "current": 0.1,
  "totalWh": 123.4,
  "temperature": 52.8,
  "enabled": true,
  "online": true
}
```

Важно:

- если Shelly offline, sample пишется как `online:false`, мощность 0;
- нельзя подменять статистику синтетическими данными;
- если нет данных, UI должен писать "Keine Daten" / "Нет данных", но не рисовать придуманные цифры.

## 10. Основные экраны

В `App.jsx` есть `appScreen`:

- `home` - новый Smart Home dashboard в стиле современного приложения.
- `sockets` - экран Steckdosen/Geraete со списком устройств.
- `model` - старый полноэкранный 3D viewer с правой панелью.

Компоненты:

- `SmartHomeDashboard`
- `SocketDashboard`
- `ThreeViewer`
- `ThermostatModalPanel`
- `SmartPlugModal`
- `ThermostatControlPanel` - старый control panel, частично еще есть.
- `EnergyStatsModal`

## 11. Что уже сделано в UI

Smart Home dashboard:

- центральная 3D-сцена;
- левая колонка: Klima, Wetter, Beleuchtung;
- правая колонка: Beleuchtung, Sicherheit, Energie, Geraete;
- нижняя навигация;
- карточка Energie показывает kWh и euro equivalent;
- кнопка Statistik открывает статистику.

Klima:

- вместо влажности добавлен переключатель комнат;
- комнаты: Wohnzimmer, Kueche, Schlafzimmer, Bad;
- температура меняется для выбранной комнаты локально кнопками `-` и `+`;
- есть точки-индикаторы комнат.

Smart Plug modal:

- окно управления розеткой в стиле термостата/Smart Home;
- есть состояние On/Off;
- есть переключатель питания;
- есть карточка энергии и настройки.

Thermostat modal:

- окно в стиле примера пользователя;
- температура регулируется через slider;
- есть кнопки plus/minus;
- есть режимы Off/Eco/Heat/Auto;
- есть защита от дергания target temperature.

## 12. Критичные ошибки, которые уже были

### 12.1. Ошибка с портом

Проблема: пользователь открывал `127.0.0.1:5173`, но там был другой проект.  
Решение: всегда проверять порт Vite и процессы. Для этого проекта часто нужен `5181`.

### 12.2. Кодировка и mojibake

Проблема: после некоторых PowerShell/Set-Content операций Unicode-символы превратились в мусор:

- `В°C`
- `вЂ`
- `вЊ`
- `в™`
- `Пџ`
- `Г¤`

Это сломало визуально весь Smart Home экран и иногда ломало код, потому что `??` превратился в `?`.

Что нельзя делать:

- не переписывать `src/App.jsx` через PowerShell `Set-Content` без явного UTF-8;
- не делать массовые replace по всему файлу без проверки синтаксиса;
- не использовать случайные Unicode-иконки, если файл уже был поврежден кодировкой.

Что делать:

- использовать `apply_patch` для точечных правок;
- после любых правок запускать:

```bash
npm run build
```

- искать повреждения:

```powershell
rg -n "В°C|В°|В·|в‚¬|вЊ|в™|в€|в†|вЂ|Пџ|B™|B°|Г¤|mВ" src/App.jsx
```

- если нужно писать файл скриптом, использовать UTF-8 без BOM:

```js
fs.writeFileSync(path, text, 'utf8')
```

или в PowerShell:

```powershell
[System.IO.File]::WriteAllText((Resolve-Path $path), $text, [System.Text.UTF8Encoding]::new($false))
```

### 12.3. Не ломать `??`

Был баг после кодировочной операции:

```js
const totalWh = energyOverview?.summary?.totalWh ? energyOverview?.totalWh ? 0
const roomTemp = thermostat?.currentC ? 22
```

Должно быть:

```js
const totalWh = energyOverview?.summary?.totalWh ?? energyOverview?.totalWh ?? 0
const roomTemp = thermostat?.currentC ?? 22
```

Такая же проблема была в `selectedClimateTemp`, `current[...] ??`, материалах Three.js и `buildSocketDashboardGeraete`.

### 12.4. Мерцание 3D-модели

Проблема: при экспериментах со сценой модель моргала черным, камера откидывалась назад, маркеры съезжали.

Правила:

- не пересоздавать Three.js сцену без необходимости;
- не менять key/container viewer без причины;
- не запускать auto-reset камеры каждый render;
- после правки Three.js проверять в браузере, что модель не моргает;
- изменения маркеров проверять при вращении камеры и zoom.

### 12.5. Маркеры устройств

Проблемы:

- маркеры прыгали;
- просвечивали через стены;
- становились сверху всегда, а нужно было учитывать перекрытие;
- не все TV/приборы находились из-за naming.

Правила:

- не привязывать все устройства только по title;
- учитывать `sourceName`, `id`, `modelName`, `placementKey`;
- для Shelly связь должна быть независимой по `shellyId`, чтобы включение socket 3 не мигало socket 4;
- после правок проверять, что включение одной розетки не меняет соседнюю.

### 12.6. Реальная статистика

Проблема: раньше были демо-графики. Пользователь явно попросил реальные данные.

Правила:

- не рисовать фейковую статистику;
- использовать только `server/data/energy-history.json`;
- для приборов без Shelly показывать `Keine Daten`;
- не смешивать Shelly TV и другую розетку в одной строке.

## 13. Текущие важные пользовательские требования

- Все приложение должно быть на немецком.
- UI должен быть красивым, в стиле современного Smart Home dashboard.
- Скрывать технические поля вроде raw JSON, IP показывать только там, где пользователь сам настраивает устройство.
- 3D-сцена должна быть стабильной, модель по центру.
- Розетки должны работать независимо друг от друга.
- Статистика должна быть реальной.
- Термостат должен обновляться, если температуру поменяли вручную.
- В климатической карточке вместо влажности нужно пролистывать комнаты.

## 14. Проверки перед сдачей любой новой правки

Минимум:

```bash
npm run build
```

Проверить битую кодировку:

```powershell
rg -n "В°C|В°|В·|в‚¬|вЊ|в™|в€|в†|вЂ|Пџ|B™|B°|Г¤|mВ" src/App.jsx
```

Проверить backend:

```powershell
Invoke-RestMethod http://127.0.0.1:3001/api/shelly/devices | ConvertTo-Json -Depth 8
Invoke-RestMethod http://127.0.0.1:3001/api/energy/history?range=day"&"deviceId=all"&"metric=watts | ConvertTo-Json -Depth 8
Invoke-RestMethod http://127.0.0.1:3001/api/thermostats/gateways | ConvertTo-Json -Depth 8
```

Проверить браузер:

- открыть правильный порт, обычно `http://127.0.0.1:5181/`;
- проверить Smart Home экран;
- кликнуть розетку;
- кликнуть термостат;
- открыть Statistik;
- повернуть/приблизить 3D-модель;
- убедиться, что маркеры не съехали.

## 15. Что делать в новом чате первым делом

1. Открыть `C:\rob\gar`.
2. Прочитать этот файл.
3. Проверить `npm run build`.
4. Проверить текущий порт frontend.
5. Не начинать с переписывания `App.jsx` целиком.
6. Любые UI-правки делать маленькими патчами.
7. После каждой крупной правки смотреть экран в браузере.

## 16. Ближайшие хорошие следующие шаги

Климат:

- сделать комнаты не локальными mock-комнатами, а связать с реальными термостатами/датчиками;
- добавить комнатам маленькие карточки: current temp, target temp, mode;
- добавить swipe/drag для переключения комнат.

Устройства:

- вынести device config из `App.jsx` в отдельный файл;
- сделать отдельный stable mapping model object -> real device;
- добавить UI для редактирования привязки IP/маркера без риска смешать socket 3/4/7.

Backend:

- добавить health endpoint;
- добавить лог последней команды Shelly;
- добавить retry/timeout настройки по устройствам.

Код:

- разбить `App.jsx` на компоненты;
- вынести ThreeViewer отдельно;
- вынести Shelly/Thermostat UI отдельно;
- добавить тестовые fixtures для energy history.

