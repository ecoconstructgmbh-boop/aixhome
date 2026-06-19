# SmartHome Project Handoff

Последнее обновление: 2026-06-08  
Проект: AIX Home / SmartHome dashboard  
Основной путь проекта: `C:\dev\SmartHome`

## 1. Самое важное для нового чата

Этот файл нужен, чтобы быстро продолжить разработку SmartHome в новом чате без потери контекста.

Главная рабочая папка проекта:

```txt
C:\dev\SmartHome
```

Путь:

```txt
C:\Users\andre\2143\Документы\SmartHome
```

является `Junction`-ссылкой на:

```txt
C:\dev\SmartHome
```

То есть это не отдельная копия, а тот же самый проект.

Старый путь из контекста Codex:

```txt
C:\Users\andre\OneDrive\Документы\SmartHome
```

на момент проверки не существовал. Поэтому дальше лучше всегда работать из:

```txt
C:\dev\SmartHome
```

Главные файлы для текущей работы:

```txt
C:\dev\SmartHome\src\App.jsx
C:\dev\SmartHome\src\styles.css
C:\dev\SmartHome\server\index.js
C:\dev\SmartHome\package.json
```

Главный экран, который сейчас активно разрабатывается: новый модульный `Home`.

## 2. Как запустить проект

Установка зависимостей уже была сделана, папка `node_modules` есть.

Обычный запуск:

```powershell
cd C:\dev\SmartHome
npm run dev
```

Команда `npm run dev` запускает одновременно:

```txt
npm run dev:client
npm run dev:server
```

Скрипты из `package.json`:

```json
{
  "dev": "concurrently \"npm run dev:client\" \"npm run dev:server\"",
  "dev:client": "vite --host 127.0.0.1",
  "dev:server": "node --watch server/index.js",
  "build": "vite build",
  "start": "node server/index.js"
}
```

По умолчанию Vite может стартовать на:

```txt
http://127.0.0.1:5173/
```

Но во время текущей работы приложение часто открывалось на:

```txt
http://127.0.0.1:5200/
```

Чтобы принудительно запустить клиент на `5200`:

```powershell
cd C:\dev\SmartHome
npm run dev:client -- --port 5200 --strictPort
```

Backend/server:

```txt
http://localhost:3001
```

Проверка production build:

```powershell
cd C:\dev\SmartHome
npm run build
```

Последние проверки `npm run build` проходили успешно. Есть предупреждение Vite о большом чанке больше 500 kB, но это не ошибка.

## 3. Технологии

Frontend:

- React 18
- Vite
- Three.js
- CSS без отдельного UI-фреймворка

Backend:

- Express 5
- Node.js
- `ws`
- API для Shelly устройств
- API для термостатов Shelly BLU TRV через gateway
- API для истории энергопотребления
- API для погоды через Open-Meteo и Nominatim
- API для Ollama моделей

3D:

- Three.js
- `FBXLoader`
- `GLTFLoader`
- `OBJLoader`
- `MTLLoader`
- Основная модель: `/models/full2-building/full.fbx`

## 4. Структура проекта

Ключевая структура:

```txt
C:\dev\SmartHome
  package.json
  vite.config.js
  index.html
  src
    App.jsx
    main.jsx
    styles.css
  server
    index.js
    energyHistory.js
    shellyDevices.js
    shellyGateways.js
    siteData.js
    api-key.txt
    data
      energy-history.json
  public
    assets
      aix-home-logo.png
      devices
      rooms
      weather
      climate
    models
      full2-building
        full.fbx
        textures
      full.fbx
      Test.fbx
      untitled2
```

## 5. Главные assets

### Логотипы

```txt
public/assets/aix-home-logo.png
public/assets/aix-ki-logo.png
public/assets/aix-ki-logo.ico
```

### Комнаты

Используются в виджете климата, виджете комнат и модальном окне управления комнатой:

```txt
public/assets/rooms/all.png
public/assets/rooms/bedroom.png
public/assets/rooms/kitchen.png
public/assets/rooms/bathroom.png
public/assets/rooms/kids-room.png
public/assets/rooms/toilet.png
```

Комнаты, которых сейчас нет как реальных карточек:

- Balcony
- Living room
- Office
- Hallway

Их специально убирали, потому что для них не было подходящих фото. После последней комнаты в `RoomsWidget` есть карточка `Add`.

### Погода

```txt
public/assets/weather/sunny.png
public/assets/weather/partly-cloudy.png
public/assets/weather/cloudy.png
public/assets/weather/rain.png
public/assets/weather/snow.png
public/assets/weather/thunderstorm.png
public/assets/weather/fog.png
public/assets/weather/wind.png
public/assets/weather/night-partly-cloudy.png
```

### Устройства

Сгенерированные и обработанные картинки устройств:

```txt
public/assets/devices/lamp.png
public/assets/devices/socket.png
public/assets/devices/switch.png
public/assets/devices/thermostat.png
public/assets/devices/motion-sensor.png
public/assets/devices/smart-lock.png
public/assets/devices/_preview.jpg
```

Сейчас в модальном окне комнаты в блоке `Devices` используются:

```txt
lamp.png
socket.png
switch.png
```

### 3D модель

Основной путь:

```txt
public/models/full2-building/full.fbx
```

Текстуры:

```txt
public/models/full2-building/textures
```

## 6. Главный файл `src/App.jsx`

Почти вся логика приложения находится в одном большом файле:

```txt
src/App.jsx
```

Важно: файл большой, около 188 KB. В нем есть старые экраны, новый модульный Home, 3D viewer, логика устройств, термостатов, энергии, погоды и модальные окна.

### Главные импорты

```js
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
```

### Основная модель

```js
const defaultModelUrl = '/models/full2-building/full.fbx'
const defaultModelName = 'full.fbx'
```

### Цена электроэнергии

```js
const energyPriceEurPerKwh = 0.37
```

Используется в Energy widget и других расчетах стоимости.

### Важные localStorage ключи

```js
const deviceNamesStorageKey = 'aix-home-device-names'
const deviceBindingsStorageKey = 'aix-home-device-bindings'
const devicePlacementsStorageKey = 'aix-home-device-placements'
const deletedGeraeteStorageKey = 'aix-home-deleted-devices'
const widgetLayoutStorageKey = 'aix-home-widget-layout-v31'
```

`widgetLayoutStorageKey` отвечает за сохранение позиции виджетов на новом Home.

Если сетка виджетов выглядит странно после правок, можно очистить этот ключ в браузере:

```js
localStorage.removeItem('aix-home-widget-layout-v31')
```

## 7. Главный React state

В `App()` есть основные состояния:

- `modelFile`, `modelUrl`, `loadingState`
- `devices`
- `selectedDeviceId`
- `selectedThermostatId`
- `selectedPlugId`
- `autoRotate`
- `wireframe`
- `grid`
- `view`
- `panelOpen`
- `shellyStatus`
- `appScreen`
- `energyOverview`
- `statsModalOpen`
- `deviceNames`
- `deviceBindings`
- `devicePlacements`
- `deletedDeviceIds`
- `thermostatGateways`
- `weather`
- `thermostatStatus`

Главный переключатель экранов:

```js
const [appScreen, setAppScreen] = useState('home')
```

Для `home` сейчас используется новый модульный экран:

```jsx
<ModularHomeScreen ... />
```

Старые Home-компоненты сохранены в коде, но не являются основной текущей работой.

## 8. Backend API

Файл:

```txt
server/index.js
```

Основной порт:

```js
const port = process.env.PORT || 3001
```

### API endpoints

Health:

```txt
GET /api/health
```

Site data:

```txt
GET /api/site-data
```

Weather:

```txt
GET /api/weather?lat=...&lon=...
```

Использует:

- Open-Meteo
- Nominatim reverse geocoding

Shelly devices:

```txt
GET  /api/shelly/devices
GET  /api/shelly/devices/:id/status
POST /api/shelly/devices/:id/switch
```

Thermostat gateways:

```txt
GET  /api/thermostats/gateways
POST /api/thermostats/gateways/:id/discover
GET  /api/thermostats/gateways/:gatewayId/trv/:trvId/status
POST /api/thermostats/gateways/:gatewayId/trv/:trvId/target
```

Energy:

```txt
GET /api/energy/history
GET /api/energy/summary
```

Ollama:

```txt
GET /api/models
```

История энергии хранится здесь:

```txt
server/data/energy-history.json
```

Файл большой, около 9 MB.

## 9. Новый модульный Home

Основной компонент:

```js
function ModularHomeScreen(...)
```

В текущей версии Home состоит из виджетов:

- `ClimateWidget`
- `WeatherWidget`
- `EnergyWidget`
- `ModelWidgetPlaceholder`
- `RoomsWidget`

Виджеты создаются в `homeWidgets`:

```js
const homeWidgets = useMemo(() => [
  { id: 'climate', type: 'high', content: <ClimateWidget ... /> },
  { id: 'weather', type: 'low', content: <WeatherWidget ... /> },
  { id: 'energy', type: 'low', content: <EnergyWidget ... /> },
  { id: 'model', type: 'large', content: <ModelWidgetPlaceholder ... /> },
  { id: 'rooms', type: 'large', content: <RoomsWidget ... /> },
], ...)
```

### Размеры виджетов

Важная часть:

```js
const widgetSlotGap = 24
const widgetSlotPadding = 22
const widgetSlotWidth = 340
const widgetSizes = {
  high: { width: 340, height: 430 },
  low: { width: 340, height: 236 },
  large: { width: 704, height: 430 },
}
```

Пользователь настаивал, что типов размеров должно быть ровно три:

1. `high` - высокий, как Climate.
2. `low` - низкий, как Weather/Energy.
3. `large` - широкий, как 3D model / Rooms, по ширине как два обычных виджета плюс отступ.

### Типы виджетов

```js
const widgetTypes = {
  climate: 'high',
  energy: 'low',
  rooms: 'large',
  weather: 'low',
  model: 'large',
}
```

### Default layout

```js
const defaultWidgetLayout = {
  climate: { x: 22, y: 286 },
  energy: { x: 410, y: 286 },
  rooms: { x: 22, y: 454 },
  weather: { x: 22, y: 22 },
  model: { x: 410, y: 22 },
}
```

Но фактическая позиция может пересчитываться адаптивно через layout функции ниже.

### Drag and snap

Компоненты:

```js
function WidgetCanvas({ widgets })
function DraggableWidget(...)
```

Идея:

- пользователь перетаскивает виджет;
- во время drag позиция обновляется;
- на pointer up позиция снапится в разрешенные слоты;
- позиции сохраняются в `localStorage`;
- виджеты не должны уходить за экран;
- виджеты должны вести себя как сетка, а не как свободный хаотичный canvas.

Важно: drag/snap уже много раз правился. Если продолжать эту тему, сначала изучить функции:

- `getDefaultWidgetPosition`
- `normalizeWidgetLayout`
- `arrangeWidgetLayout`
- `clampWidgetPosition`
- `getWidgetLayoutMetrics`

Они находятся ниже `DraggableWidget` в `src/App.jsx`.

## 10. Нижняя навигация Home

Класс:

```css
.modular-bottom-nav
```

Содержит кнопки:

- Home
- Rooms
- Automation
- Devices
- 3D Model
- Settings

Пользователь хотел, чтобы нижняя плашка всегда оставалась внизу Home.

Кнопка `Devices` открывает существующий экран устройств:

```js
onOpenSockets={() => setAppScreen('sockets')}
```

Кнопка `3D Model` открывает экран модели:

```js
onOpenModel={() => setAppScreen('model')}
```

## 11. ClimateWidget на Home

Компонент:

```js
function ClimateWidget({ currentTemp, targetTemp })
```

Требования пользователя:

- максимально похож на референс;
- белая мягкая карточка;
- оранжевая дуга температуры;
- кнопки `-` и `+`;
- кнопки должны быть центрированы относительно концов дуги;
- нижний блок с комнатами;
- свайп комнат;
- первая вкладка `All`;
- фото комнат в нижнем блоке;
- табы/точки под фото;
- без старой строки Humidity.

Текущие комнаты в ClimateWidget:

```js
const rooms = [
  { name: 'All', image: '/assets/rooms/all.png' },
  { name: 'Bedroom', image: '/assets/rooms/bedroom.png' },
  { name: 'Kids room', image: '/assets/rooms/kids-room.png' },
  { name: 'Bathroom', image: '/assets/rooms/bathroom.png' },
  { name: 'Kitchen', image: '/assets/rooms/kitchen.png' },
  { name: 'Toilet', image: '/assets/rooms/toilet.png' },
]
```

Управление температурой пока локальное:

- `-` уменьшает локальный `draftTemp`;
- `+` увеличивает локальный `draftTemp`;
- реальная отправка в термостат из Home Climate еще не подключена.

Есть отдельная логика реального термостата через `setThermostatTarget`, но этот Home-widget пока не вызывает ее.

## 12. WeatherWidget

Компонент:

```js
function WeatherWidget({ description, temperature })
```

Использует сгенерированные weather icons:

```js
const weatherIcon = `/assets/weather/${state.icon}.png`
```

Маппинг описания в иконку:

```js
function getWeatherState(description = '')
```

Fallback:

- temperature: `18`
- description: `Partly cloudy`

Визуально виджет должен быть такого же soft/neomorphic стиля, как остальные маленькие виджеты.

## 13. EnergyWidget

Компонент:

```js
function EnergyWidget({ energyOverview })
```

Размер: `low`, как Weather.

Показывает:

- заголовок `Energy`
- тренд `8% vs yesterday`
- график энергопотребления
- `Today usage`
- снизу `kWh / €`

Стоимость считается по:

```js
const energyPriceEurPerKwh = 0.37
```

Fallback series:

```js
const fallbackSeries = [4, 6, 10, 5, 8, 6, 4, 5, 9, 13, 7, 6, 11, 16, 8, 7, 10, 6, 14, 18, 8, 6]
```

Пользователь просил:

- убрать иконку возле заголовка;
- график сделать на всю ширину;
- `12.4 kWh` поставить снизу;
- через slash писать, сколько потрачено в евро.

Текущий формат:

```jsx
<strong>{formatNumber(totalKwh)}</strong>
<span>kWh / ... €</span>
```

## 14. 3D Model widget

Компонент:

```js
function ModelWidgetPlaceholder(...)
```

Требования пользователя:

- это виджет размера `large`;
- по ширине как два обычных виджета плюс отступ;
- высота как Climate;
- внутри только 3D окно;
- без заголовка;
- только три точки меню;
- фон должен быть как у других виджетов, светлый;
- модель должна быть приближена в мини-виджете примерно в 2 раза;
- при нажатии на 3D widget открывается большое окно почти на весь экран.

Текущие настройки мини-viewer:

```jsx
<ThreeViewer
  autoRotate
  grid={false}
  labelVariant="icon"
  sceneBackground="#fbfbfa"
  selectedView="angle"
  softScene
  viewZoom={2}
  wireframe={false}
/>
```

Expanded modal:

```js
modelExpanded
```

Открывается через:

```js
onExpand={() => setModelExpanded(true)}
```

## 15. RoomsWidget

Компонент:

```js
function RoomsWidget({ devices, roomTemp })
```

Размер: `large`, такой же тип, как 3D widget.

Виджет показывает:

- заголовок `Rooms`
- карточки комнат с фото;
- только температуру на карточке;
- в конце карточка `Add`;
- статус `All systems normal`.

Текущие комнаты:

```js
[
  Bedroom,
  Kitchen,
  Bathroom,
  Kids room,
  Toilet
]
```

Балкон, Living room и другие без фото убраны.

По клику на комнату открывается `RoomControlModal`.

## 16. RoomControlModal

Компонент:

```js
function RoomControlModal({ devicesCount, onClose, room, roomTemp })
```

Это большое окно управления комнатой.

Открывается по клику на комнату в `RoomsWidget`.

Сейчас оно на английском. Пользователь просил весь интерфейс держать на английском.

### Header

Содержит:

- back arrow
- room title, например `Bedroom`
- `6 devices · 2 relays`
- `All systems normal`
- `Automation`
- `Room settings`

Пользователь просил перенести нижние элементы наверх, на уровень заголовка. Сейчас они в header справа.

### Layout

CSS:

```css
.room-modal-content {
  display: grid;
  grid-template-columns: 48.5% minmax(0, 1fr);
  grid-template-rows: 288px 154px minmax(168px, 1fr);
  gap: 16px;
}
```

Основные зоны:

1. Слева: фото комнаты + график климата за сутки.
2. Справа сверху: Climate panel.
3. Справа середина: Lighting panel.
4. Снизу на всю ширину: Devices panel.

## 17. RoomControlModal: фото и 24h temperature chart

Слева сверху:

```jsx
<div className="room-modal-photo">
  <img src={room.image} alt="" />
  <span>Climate comfort</span>
</div>
```

Под фото:

```jsx
<div className="room-temperature-stats">
```

Показывает:

- `24h temperature`
- среднюю температуру;
- min/max;
- график по 24 часам.

Текущий tempHistory:

```js
const tempHistory = useMemo(() => (
  [roomTemp - 1.2, roomTemp - 1, roomTemp - 0.8, roomTemp - 0.5, roomTemp - 0.4, roomTemp - 0.2, roomTemp, roomTemp + 0.3, roomTemp + 0.5, roomTemp + 0.8, roomTemp + 1, roomTemp + 0.7, roomTemp + 0.4, roomTemp + 0.2, roomTemp, roomTemp - 0.1, roomTemp - 0.3, roomTemp - 0.4, roomTemp - 0.2, roomTemp + 0.1, roomTemp + 0.3, roomTemp + 0.2, roomTemp - 0.1, roomTemp - 0.4]
), [roomTemp])
```

Структура одного столбика:

```jsx
<span className="room-temp-bar" style={{ '--temp-height': '...' }}>
  <span className="room-temp-stack">
    <b>{index % 2 === 0 ? `${Math.round(value)}°` : ''}</b>
    <i aria-hidden="true" />
  </span>
  <em>{String(index).padStart(2, '0')}</em>
</span>
```

Важно:

- градусы показываются сверху через один пункт;
- время `00-23` показывается снизу вертикально;
- последние правки были именно вокруг того, чтобы градусы повторяли рельеф графика и не вылезали за блок.

Если продолжать править chart, смотреть CSS:

```css
.room-temperature-stats
.room-temperature-chart
.room-temp-bar
.room-temp-stack
.room-temperature-chart b
.room-temperature-chart i
.room-temperature-chart em
```

## 18. RoomControlModal: Climate panel

Секция:

```jsx
<section className="room-modal-climate">
```

Содержит:

- заголовок `Climate`
- дугу температуры;
- значение `22°C`;
- кнопки `-` и `+`;
- блоки справа:
  - Mode / Comfort
  - Fan / Auto
  - Heating / On

Пользователь просил:

- убрать `Current temperature`;
- убрать лишние градусы снизу;
- убрать иконки справа у кнопок климата;
- отцентрировать кнопки относительно дуги.

Кнопки сейчас позиционируются в CSS:

```css
.room-climate-controls {
  left: 34px;
  bottom: 18px;
  grid-template-columns: 58px 108px 58px;
}
```

## 19. RoomControlModal: Lighting panel

Секция:

```jsx
<section className="room-modal-lighting">
```

Компонент карточки:

```js
function RoomLightCard({ light, onToggle })
```

Текущие lights:

```js
[
  { id: 'main', title: 'Main light', enabled: true, icon: 'ceiling' },
  { id: 'left', title: 'Left lamp', enabled: true, icon: 'lamp' },
  { id: 'right', title: 'Right lamp', enabled: true, icon: 'lamp' },
  { id: 'bed', title: 'Bed backlight', enabled: true, icon: 'strip' },
]
```

Последняя крупная правка:

- блок света переработан;
- названия больше не должны обрезаться как `Right la...`;
- добавлен CSS-only soft 3D элемент света;
- состояние `On/Off`;
- выключенный свет делает карточку более приглушенной.

Текущая структура карточки:

```jsx
<article className={`room-light-card${light.enabled ? ' is-on' : ' is-off'}`}>
  <span className={`room-light-visual ${light.icon}`} aria-hidden="true" />
  <div className="room-light-head">
    <div>
      <strong>{light.title}</strong>
    </div>
    <button className="room-light-power">On/Off</button>
  </div>
</article>
```

Важные CSS классы:

```css
.room-light-grid
.room-light-card
.room-light-card.is-on
.room-light-card.is-off
.room-light-head
.room-light-head strong
.room-light-visual
.room-light-visual.lamp
.room-light-visual.strip
.room-light-power
```

## 20. RoomControlModal: Devices panel

Секция:

```jsx
<section className="room-modal-devices">
```

Компонент:

```js
function RoomDeviceCard({ device, onToggle })
```

Текущие roomDevices:

```js
[
  { id: 'window-lamp', title: 'Lamp', type: 'Plug', value: '80 W', enabled: true, icon: 'lamp', image: '/assets/devices/lamp.png' },
  { id: 'humidifier', title: 'Socket', type: 'Plug', value: '25 W', enabled: true, icon: 'socket', image: '/assets/devices/socket.png' },
  { id: 'tv', title: 'Socket', type: 'Plug', value: '110 W', enabled: true, icon: 'socket', image: '/assets/devices/socket.png' },
  { id: 'floor', title: 'Switch', type: 'Relay', value: 'On', enabled: true, icon: 'switch', image: '/assets/devices/switch.png' },
  { id: 'bed-light', title: 'Switch', type: 'Relay', value: 'On', enabled: true, icon: 'switch', image: '/assets/devices/switch.png' },
]
```

Пользователь просил:

- на английском;
- устройство должно называться только типом устройства;
- убрать дублирование названия;
- иконку, название и переключатель расположить гармонично;
- переключатель должен реально двигаться.

Переключатель был исправлен: раньше ручка всегда стояла справа. Сейчас у `.room-device-card .room-switch.on span` есть:

```css
transform: translateX(72px);
```

Для off состояние ручка слева.

Важные CSS классы:

```css
.room-modal-devices
.room-device-row
.room-device-card
.room-device-icon
.room-device-card .room-switch
.room-device-card .room-switch span
.room-device-card .room-switch.on span
```

## 21. ThreeViewer

Главный компонент 3D:

```js
function ThreeViewer(...)
```

Он отвечает за:

- создание Three.js сцены;
- загрузку FBX/OBJ/GLTF;
- OrbitControls;
- autoRotate;
- wireframe;
- grid;
- labels;
- выделение устройств;
- размещение устройств;
- fallback model;
- softScene;
- model zoom.

Важные props:

- `modelFile`
- `modelUrl`
- `devices`
- `devicePlacements`
- `onGeraeteDetected`
- `onSelectDevice`
- `onToggleDevice`
- `selectedView`
- `sceneBackground`
- `softScene`
- `viewZoom`
- `labelVariant`

В mini 3D widget используется:

```js
viewZoom={2}
softScene
sceneBackground="#fbfbfa"
```

## 22. Старые экраны

В проекте есть не только новый Home. Остались старые/другие экраны:

- старый dashboard;
- sockets/devices экран;
- model screen;
- energy/statistics screen;
- thermostat modal;
- smart plug modal;
- старый HomeDashboard;
- SmartHomeDashboard.

Они сохранены, потому что пользователь не хотел удалять старый Home сразу. Но видимый Home сейчас должен быть новый `ModularHomeScreen`.

## 23. Языки и mojibake

В коде есть старые немецкие строки и местами сломанная кодировка, например:

```txt
KР“Сche
В°C
вљ™
```

Это legacy/mojibake из старого кода. Новый модульный Home и Room modal пользователь просил держать на английском.

Важно:

- не переводить новый UI обратно на русский;
- не мешать немецкие подписи в новых блоках;
- если править старые экраны, быть осторожным с кодировкой.

## 24. Design direction

Общий стиль, который пользователь хочет:

- белые/молочные карточки;
- мягкие тени;
- neomorphic / soft 3D;
- оранжевые акценты;
- чистый светлый фон;
- без декоративных градиентных шаров;
- все виджеты в одном стиле;
- аккуратные отступы;
- текст не должен вылезать;
- карточки не должны выглядеть как случайные панели.

Главный референс был smart home UI с карточками:

- Climate
- Weather
- Lighting
- Energy
- Smart Plug
- Security

Цель: виджеты должны быть похожи по духу на этот референс.

## 25. Основные требования пользователя, которые уже влияют на код

### Модульный Home

- Home должен состоять из виджетов.
- Виджеты должны перетаскиваться.
- Виджеты не должны налезать друг на друга.
- Виджеты должны вставать в специальные слоты, а не в случайное место.
- Между виджетами всегда должен быть одинаковый отступ.
- Сетка должна учитывать три размера виджетов.
- Нижняя навигация всегда внизу.

### Размеры виджетов

Только три размера:

- `high` - 340 x 430
- `low` - 340 x 236
- `large` - 704 x 430

3D widget:

- ширина как два обычных виджета + gap;
- высота как Climate;
- внутри 3D окно;
- без заголовка.

### Room management widget

- Размер как 3D model.
- Карточки комнат с фото.
- Только градусы на карточке.
- В конце Add card.
- По клику открывается детальное окно комнаты.

### Room modal

- Английский интерфейс.
- Header: room title + status/actions.
- Слева фото комнаты.
- Под фото климатическая статистика за сутки.
- Справа Climate.
- Под Climate Lighting.
- Снизу Devices.

## 26. Known issues / что может требовать внимания

1. `src/App.jsx` слишком большой. Лучше не делать глобальный рефакторинг без необходимости.

2. В коде есть сломанная кодировка в старых частях. Не чинить массово, если задача точечная.

3. `npm run dev` запускает Vite на `5173`, если не указать порт. Для привычного URL надо запускать `dev:client` с `--port 5200`.

4. Codex workspace может быть старым и указывать на OneDrive путь, которого нет. Работать из `C:\dev\SmartHome`.

5. `C:\Users\andre\2143\Документы\SmartHome` - это Junction на `C:\dev\SmartHome`.

6. Если widget layout выглядит неправильно, очистить localStorage key:

```js
localStorage.removeItem('aix-home-widget-layout-v31')
```

7. В Home Climate изменения температуры пока локальные. Реальная отправка в thermostat target есть отдельно, но не подключена к Home Climate.

8. Room modal devices/lights сейчас локальные mock state, не реальные Shelly устройства.

9. Energy widget использует реальные `energyOverview`, если API доступен, иначе fallback.

10. Weather widget может показывать fallback `New York`, `18°C`, `Partly cloudy`.

## 27. Недавние последние изменения

Последние выполненные правки перед созданием этого handoff:

1. В Room modal под фото добавлен блок `24h temperature`.
2. График температуры переделан:
   - градусы сверху через один пункт;
   - время `00-23` снизу вертикально;
   - структура графика изменена на стек `degree -> bar -> time`, чтобы градусы повторяли рельеф столбиков.
3. Devices panel:
   - иконки устройств;
   - текст;
   - рабочий переключатель On/Off;
   - элементы центрированы.
4. Lighting panel:
   - добавлены CSS-only визуальные элементы света;
   - названия больше не должны обрезаться;
   - карточки имеют состояние `is-on` / `is-off`;
   - выключенный свет визуально приглушается.

## 28. Команды для нового чата

Перед работой:

```powershell
cd C:\dev\SmartHome
```

Проверить, где проект:

```powershell
Get-Item C:\dev\SmartHome,'C:\Users\andre\2143\Документы\SmartHome' | Select-Object FullName,Attributes,LinkType,Target
```

Запустить backend + frontend:

```powershell
npm run dev
```

Запустить именно frontend на `5200`:

```powershell
npm run dev:client -- --port 5200 --strictPort
```

Собрать:

```powershell
npm run build
```

Проверить процессы портов:

```powershell
Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 5173,5200,3001 } | Select-Object LocalAddress,LocalPort,OwningProcess
```

## 29. Рекомендации для следующего ассистента

1. Всегда сначала работай в:

```txt
C:\dev\SmartHome
```

2. Для точечных UI правок почти всегда нужны:

```txt
src\App.jsx
src\styles.css
```

3. Не удаляй старые компоненты без прямой просьбы. Пользователь просил старый Home временно оставить.

4. Пользователь очень чувствителен к визуальным деталям. Лучше проверять скрином/браузером после UI правок.

5. Если пользователь говорит "плохо", "съехало", "не так", нужно смотреть именно на скрин и исправлять визуально, а не объяснять.

6. Не возвращать русский в UI, если речь о текущем приложении. Пользователь специально сказал: "нужно на англ".

7. Для виджетов Home не добавлять новые произвольные размеры. Использовать только:

```txt
high, low, large
```

8. Если добавляется новый виджет, его нужно подключать через:

```js
homeWidgets
widgetTypes
widgetSizes
defaultWidgetLayout / layout functions
```

9. После правок обязательно:

```powershell
npm run build
```

10. При необходимости запускать браузер:

```txt
http://127.0.0.1:5200/
```

## 30. Потенциальные следующие задачи

Возможные продолжения, которые логично делать дальше:

1. Довести Lighting panel до окончательного вида по скрину.
2. Довести Devices panel до окончательного вида по скрину.
3. Подключить реальные Shelly devices к Room modal devices.
4. Подключить реальные lights/relays к Lighting panel.
5. Подключить Climate modal controls к реальному thermostat target API.
6. Добавить Room settings modal.
7. Добавить Automation screen.
8. Добавить Add room flow.
9. Улучшить widget drag grid.
10. Разбить `App.jsx` на компоненты, но только когда UI стабилизируется.

## 31. Быстрый mental model проекта

Проект сейчас можно понимать так:

- `App` получает реальные данные устройств, энергии, погоды и термостатов.
- Если `appScreen === 'home'`, показывается новый `ModularHomeScreen`.
- `ModularHomeScreen` строит список виджетов.
- `WidgetCanvas` отвечает за drag/snap layout.
- `ClimateWidget`, `WeatherWidget`, `EnergyWidget`, `ModelWidgetPlaceholder`, `RoomsWidget` - видимые Home widgets.
- `RoomsWidget` открывает `RoomControlModal`.
- `RoomControlModal` сейчас самый активный детальный UI: фото, климат, статистика, свет, устройства.
- `ThreeViewer` используется и на отдельном 3D экране, и внутри mini 3D widget.
- Backend в `server/index.js` дает API для реальных данных.

## 32. Файлы, которые точно нужно взять при переносе

Минимально для продолжения разработки:

```txt
C:\dev\SmartHome\src\App.jsx
C:\dev\SmartHome\src\styles.css
C:\dev\SmartHome\src\main.jsx
C:\dev\SmartHome\package.json
C:\dev\SmartHome\package-lock.json
C:\dev\SmartHome\vite.config.js
C:\dev\SmartHome\server
C:\dev\SmartHome\public\assets
C:\dev\SmartHome\public\models
```

Если переносить весь проект, проще переносить целиком:

```txt
C:\dev\SmartHome
```

Без `node_modules` можно, затем выполнить:

```powershell
npm install
```

Но на текущей машине `node_modules` уже есть.

## 33. Контрольная проверка после переноса

После открытия в новом чате:

1. Проверить путь:

```powershell
pwd
```

2. Перейти в проект:

```powershell
cd C:\dev\SmartHome
```

3. Собрать:

```powershell
npm run build
```

4. Запустить:

```powershell
npm run dev:client -- --port 5200 --strictPort
```

5. Открыть:

```txt
http://127.0.0.1:5200/
```

6. Проверить Home:

- виден логотип AIX Home;
- есть widgets;
- 3D model widget широкий;
- Climate widget высокий;
- Weather/Energy низкие;
- Rooms widget широкий;
- нижняя nav видна.

7. Проверить Room modal:

- открыть Rooms widget;
- нажать Bedroom;
- модалка открывается;
- слева фото;
- под фото график 24h temperature;
- справа Climate и Lighting;
- снизу Devices.

## 34. Финальное состояние

На момент создания этого файла проект находится в активной стадии UI-доработки нового SmartHome Home.

Главная задача текущей серии правок: собрать красивый модульный Home и детальное управление комнатой в стиле soft smart home dashboard.

Самый свежий фокус: визуальная доводка `RoomControlModal`, особенно:

- climate chart;
- lighting cards;
- device cards;
- alignment;
- text overflow;
- английский интерфейс.

