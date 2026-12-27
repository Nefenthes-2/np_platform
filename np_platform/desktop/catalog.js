// Shared by the library, the host and packaging. Only public metadata here.
export const library = [
  {
    key: 'expedition', title: 'Северный тракт', rules: 'Дозор', kind: 'Разведка и задания',
    description: 'Возьмите заказ на заставе. Исследуйте дорогу за рекой. Против стража пригодится сабля. Для мирного прохода получите грамоту.',
    party: '2 следопыта', map: '128 × 96 клеток', time: 'Туман войны',
    file: 'expedition.json', cover: 'expedition.svg', portraits: { ira: 'ira', lev: 'lev', ranger: 'bartender', sentinel: 'goblin', tower: 'panel' },
  },
  {
    key: 'tidegate', title: 'Ворота прилива', rules: 'Караул', kind: 'Квадраты и гексы',
    description: 'Проведите караван через заставу. Перейдите мост, войдите во двор и снимите печать стража. Вернитесь к восточным воротам.',
    party: '2 дозорных', map: 'Переправа и двор в 4K', time: 'Путь → бой → путь',
    file: 'tidegate.json', cover: 'tidegate-river.png', portraits: { ira: 'ira', lev: 'lev', watch: 'panel' },
  },
  {
    key: 'arena', title: 'Арена', rules: 'Поединок', kind: 'Тактический бой',
    description: 'Проверьте оружие и выберите цель. В тренировке Лев отвечает по правилам. Ведущий может передать соперника второму игроку.',
    party: '2 бойца', map: '15 × 15 клеток', time: 'По ходам',
    file: 'arena.json', cover: 'arena.svg', portraits: { ira: 'ira', lev: 'lev' },
  },
  {
    key: 'parcel', title: 'Почтовый двор', rules: 'Курьерская смена', kind: 'Создание героя и две карты',
    description: 'Выберите класс и заполните бланк. Найдите потерянную посылку на складе и вернитесь к мастеру смены во двор.',
    party: '1 курьер', map: 'Двор и склад', time: 'Свободный ход',
    file: 'parcel.json', cover: 'parcel.svg', portraits: { ira:'ira', postman:'human' },
  },
  {
    key:'outpost', title:'Заслон', rules:'Оборона поста', kind:'Бой отрядом',
    description:'Удержите пост вдвоём. Выберите несколько целей для залпа, оттесните противника от защитника. После потерь к врагу подойдёт резерв.',
    party:'2 защитника', map:'9 × 7 клеток', time:'По ходам',
    file:'outpost.json', cover:'outpost.svg', portraits:{ ira:'ira', lev:'lev', scout:'human', thrower:'goblin', reserve:'bartender' },
  },
  {
    key: 'relay', title: 'Два дозора', rules: 'Сигнальная эстафета', kind: 'Командная игра',
    description: 'Поднимите два флага раньше соперника. Запад идёт на золотые посты, Восток — на голубые. По три шага до поста, ещё одна сила нужна на флаг.',
    party: '2 × 2 связиста', map: '11 × 7 клеток', time: 'Ход команды',
    file: 'relay.json', cover: 'relay.svg', portraits: {},
  },
  {
    file: 'crossing.json', cover: 'crossing.png', portraits: { ira: 'ira', lev: 'lev', goblin: 'goblin', panel: 'panel' },
    key: 'crossing', title: 'Мост в тумане', rules: 'Переправа', kind: 'Путешествие и бой',
    description: 'Проведите Иру и Льва через мост. На привале зарядите пращу, в бою сбейте щит гоблина и зажгите фонарь на другом берегу.',
    party: '2 путника', map: '11 × 6 клеток', time: 'Три режима',
  },
  {
    file: 'lighthouse.json', cover: 'lighthouse.png', portraits: { ira: 'ira', lev: 'lev', panel: 'panel' },
    key: 'lighthouse', title: 'Маяк перед туманом', rules: 'Вахта', kind: 'Совместная игра',
    description: 'Ира несёт ключ, Лев дежурит у щита. Пройдите по настилу, передайте ключ и дважды настройте свет, пока туман не скрыл берег.',
    party: '2 техника', map: '5 × 3 клетки', time: 'Один раунд',
  },
  {
    file: 'barfight.npscript', cover: 'barfight.png', portraits: { human: 'human', goblin: 'goblin', bartender: 'bartender' },
    key: 'barfight', title: 'Barfight', rules: 'Драка в таверне', kind: 'Тактический бой',
    description: 'Человек, гоблин и бармен сходятся у стойки. Подойдите вплотную и атакуйте. У каждого четыре очка действия за ход.',
    party: '3 участника', map: '5 × 10 клеток', time: 'По ходам',
  },
  {
    file: 'travel-five.json', cover: 'travel-five.svg', portraits: {},
    key: 'travel-five', title: 'Пять путников', rules: 'Пять путников', kind: 'Движение без очереди',
    description: 'Ведите пятерых сами или раздайте их игрокам. Выберите Иру и дважды нажмите ↓, чтобы встать вместе со Львом. Щёлкните по группе для выбора героя. На (33, 2) начнётся бой.',
    party: '5 путников', map: '36 × 17 клеток', time: 'Свободно → по ходам',
  },
  {
    file: 'workshop.npscript', cover: 'workshop.png', portraits: {},
    key: 'workshop', title: 'Общая мастерская', rules: 'Мастерская', kind: 'Свободный режим',
    description: 'Пропуск открывает новое действие. Передайте его другому мастеру через поле owner и проследите, как меняются уровень и доступные умения.',
    party: '2 мастера', map: 'Без карты', time: 'Без очереди',
  },
]
