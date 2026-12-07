// Multi-language (EN / AZ / RU) dictionaries, localized unit formatters,
// and persistent theme/language preferences stored under `atm_map_prefs`.

export const PREFS_KEY = 'atm_map_prefs';
export const SUPPORTED_LANGS = ['en', 'az', 'ru'];
export const SUPPORTED_THEMES = ['swiss', 'night', 'daylight', 'sand'];

export const THEME_META_COLORS = {
  swiss: '#0F1E36',
  night: '#0F1419',
  daylight: '#1E3A8A',
  sand: '#183124',
};

export const TRANSLATIONS = {
  en: {
    status_online: 'Online',
    status_offline: 'Offline',
    status_test_gps: 'Test GPS',
    filters: 'Filters',
    menu: 'Menu',
    tap_map: 'Tap the map',
    area_not_downloaded: 'Area not downloaded',
    loading_atms: 'Loading ATMs…',
    loading_map: 'Loading map…',
    gps_requires_https: 'GPS requires HTTPS or localhost',

    set_location: 'Set location',
    my_location: 'My location',
    list: 'List',
    route: 'Route',
    clear_route: 'Clear route',
    finding_route: 'Finding route…',
    finding_atms: 'Finding ATMs…',
    atms_within_dock: '{count} ATMs · {radius} {unit}',
    atms_within_list: '{count} within {radius} {unit}',
    retry: 'Retry',
    show_more: 'Show more ({remaining} more)',
    search_error_generic: 'Could not search area.',
    searching: 'Searching…',
    searched_within: 'Searched within {radius} {unit}',

    filters_title: 'Filters',
    filters_subtitle: 'Radius, availability, and bank',
    search_radius: 'Radius',
    radius_auto: 'Auto (nearest 15)',
    availability: 'Availability',
    only_24h: '24/7 only',
    bank: 'Bank',
    all_banks: 'All banks',
    reset: 'Reset',
    apply: 'Apply',
    close: 'Close',
    hours_unknown: 'Hours unknown',
    hours_24h: '24/7',
    cash_in: 'Cash-in',
    unknown_bank: 'Unknown bank',
    nearest_atms: 'Nearest ATMs',
    no_atms_within: 'No ATMs within {radius} {unit}',
    no_atm_data_yet: 'No ATM data for this area yet',
    no_offline_data: 'No offline data for this area',
    data_note: 'ATM data from OpenStreetMap — may be incomplete or outdated.',

    route_walk: '{dist} · {time} walk',
    route_offline_metrics: '{dist} · ~{time} ({compass})',
    route_online_note: 'Walking route via Valhalla (OpenStreetMap)',
    route_offline_note: 'Offline: straight-line guidance only',

    gps_err_insecure: 'GPS requires HTTPS or localhost',
    gps_err_denied: 'Location permission denied in browser settings',
    gps_err_unavailable: 'Location unavailable (check Windows/OS Location settings)',
    gps_err_timeout: 'Location request timed out — try again or use Set location',
    gps_requesting: 'Requesting real GPS…',
    gps_using_real: 'Distances from your real GPS location:',
    gps_using_test: 'Distances from test location (drag pin to move):',
    cache_cleared: 'Cache cleared.',
    gps_finding: 'Finding your location…',

    tools_title: 'Menu & Tools',
    tools_subtitle: 'GPS, settings & offline utilities',
    settings_title: 'Settings',
    theme_label: 'Theme',
    language_label: 'Language',
    theme_swiss: 'Swiss',
    theme_night: 'Night',
    theme_daylight: 'Daylight',
    theme_sand: 'Sand',
    use_real_gps: 'Use real GPS',
    offline_maps: 'Offline maps',
    clear_atm_cache: 'Clear ATM cache',
    debug_info: 'Debug Info',
    dbg_mode: 'Mode',
    dbg_ref: 'Reference',
    dbg_radius: 'Radius',
    dbg_total: 'Loaded ATMs',
    dbg_inside: 'Inside radius',
    dbg_tiles: 'Tiles loaded',
    dbg_ms: 'Load time',
    dbg_source: 'Source',

    offline_subtitle: 'Country basemaps & ATM bundles',
    offline_needs_https: 'Offline packs need HTTPS or localhost',
    world_overlay_on: 'World overlay: ON',
    world_overlay_off: 'World overlay: OFF',
    storage_checking: 'Storage: checking…',
    storage_used: 'Storage used: {used}',
    storage_used_of: 'Storage used: {used} / {quota}',
    search_countries: 'Search countries…',
    no_matching_countries: 'No matching countries.',
    delete_all: 'Delete all',
    coming_soon: 'Coming soon',
    soon_short: 'Soon',
    download: 'Download',
    downloaded: 'Downloaded',
    paused: 'Paused',
    update_available: 'Update available',
    pause: 'Pause',
    resume: 'Resume',
    cancel: 'Cancel',
    update: 'Update',
    delete: 'Delete',
    download_needs_internet: 'Download needs internet',
    free_storage: 'Free storage: {free}',
    storage_ready: 'Storage ready',
    suggest_download: 'You are in {country}. Download its offline map?',
    dismiss: 'Dismiss',
    offline_pack_coming_soon: 'Offline pack coming soon',
    atms_available_offline: '{count} ATMs available for offline use',
    atms_downloaded: '{count} ATMs · Downloaded ({quality})',
    atms_update_available: '{count} ATMs · Update available',
    only_aze_tur_available: 'Only Azerbaijan and Türkiye packs are available right now.',
    verifying_checksum: 'Verifying checksum… ',

    unit_m: 'm',
    unit_km: 'km',
    unit_min: 'min',
    unit_h: 'h',
  },

  az: {
    status_online: 'Onlayn',
    status_offline: 'Oflayn',
    status_test_gps: 'Test GPS',
    filters: 'Filtrlər',
    menu: 'Menyu',
    tap_map: 'Xəritəyə toxunun',
    area_not_downloaded: 'Ərazi yüklənməyib',
    loading_atms: 'Bankomatlar yüklənir…',
    loading_map: 'Xəritə yüklənir…',
    gps_requires_https: 'GPS üçün HTTPS və ya localhost tələb olunur',

    set_location: 'Məkan seç',
    my_location: 'Mənim məkanım',
    list: 'Siyahı',
    route: 'Marşrut',
    clear_route: 'Marşrutu sil',
    finding_route: 'Marşrut axtarılır…',
    finding_atms: 'Bankomatlar axtarılır…',
    atms_within_dock: '{count} bankomat · {radius} {unit}',
    atms_within_list: '{radius} {unit} daxilində {count}',
    retry: 'Yenidən cəhd',
    show_more: 'Daha çox ({remaining})',
    search_error_generic: 'Ərazini axtarmaq olmadı.',
    searching: 'Axtarılır…',
    searched_within: '{radius} {unit} daxilində axtarıldı',

    filters_title: 'Filtrlər',
    filters_subtitle: 'Radius, iş rejimi və bank',
    search_radius: 'Radius',
    radius_auto: 'Avto (ən yaxın 15)',
    availability: 'İş rejimi',
    only_24h: 'Yalnız 24/7',
    bank: 'Bank',
    all_banks: 'Bütün banklar',
    reset: 'Sıfırla',
    apply: 'Tətbiq et',
    close: 'Bağla',
    hours_unknown: 'Saat məlum deyil',
    hours_24h: '24/7',
    cash_in: 'Nağd qəbul',
    unknown_bank: 'Naməlum bank',
    nearest_atms: 'Ən yaxın bankomatlar',
    no_atms_within: '{radius} {unit} daxilində bankomat yoxdur',
    no_atm_data_yet: 'Bu ərazi üçün hələ bankomat məlumatı yoxdur',
    no_offline_data: 'Bu ərazi üçün oflayn məlumat yoxdur',
    data_note: 'Məlumatlar OpenStreetMap-dəndir — natamam və ya köhnə ola bilər.',

    route_walk: '{dist} · {time} piyada',
    route_offline_metrics: '{dist} · ~{time} ({compass})',
    route_online_note: 'Valhalla ilə piyada marşrutu (OpenStreetMap)',
    route_offline_note: 'Oflayn: yalnız düz xətt üzrə istiqamət',

    gps_err_insecure: 'GPS üçün HTTPS və ya localhost tələb olunur',
    gps_err_denied: 'Brauzer ayarlarında məkan icazəsi rədd edilib',
    gps_err_unavailable: 'Məkan əlçatan deyil (Windows/ƏS məkan ayarlarını yoxlayın)',
    gps_err_timeout: 'Məkan sorğusunun vaxtı bitdi — yenidən cəhd edin və ya Məkan seçin',
    gps_requesting: 'Real GPS sorğulanır…',
    gps_using_real: 'Real GPS məkanınızdan məsafələr:',
    gps_using_test: 'Test məkanından məsafələr (dəyişmək üçün sancağı sürüşdürün):',
    cache_cleared: 'Keş təmizləndi.',
    gps_finding: 'Məkanınız axtarılır…',

    tools_title: 'Menyu və Alətlər',
    tools_subtitle: 'GPS, ayarlar və oflayn alətlər',
    settings_title: 'Ayarlar',
    theme_label: 'Tema',
    language_label: 'Dil',
    theme_swiss: 'İsveçrə',
    theme_night: 'Gecə',
    theme_daylight: 'Gündüz',
    theme_sand: 'Qum',
    use_real_gps: 'Real GPS istifadə et',
    offline_maps: 'Oflayn xəritələr',
    clear_atm_cache: 'Keşi təmizlə',
    debug_info: 'Debug Məlumatı',
    dbg_mode: 'Rejim',
    dbg_ref: 'Koordinat',
    dbg_radius: 'Radius',
    dbg_total: 'Yüklənmiş',
    dbg_inside: 'Radius daxili',
    dbg_tiles: 'Tayllar',
    dbg_ms: 'Yüklənmə vaxtı',
    dbg_source: 'Mənbə',

    offline_subtitle: 'Ölkə xəritələri və bankomat paketləri',
    offline_needs_https: 'Oflayn paketlər üçün HTTPS və ya localhost lazımdır',
    world_overlay_on: 'Dünya örtüyü: AÇIQ',
    world_overlay_off: 'Dünya örtüyü: BAĞLI',
    storage_checking: 'Yaddaş: yoxlanılır…',
    storage_used: 'İstifadə olunan yaddaş: {used}',
    storage_used_of: 'İstifadə olunan yaddaş: {used} / {quota}',
    search_countries: 'Ölkə axtar…',
    no_matching_countries: 'Uyğun ölkə tapılmadı.',
    delete_all: 'Hamısını sil',
    coming_soon: 'Tezliklə',
    soon_short: 'Tezliklə',
    download: 'Yüklə',
    downloaded: 'Yüklənib',
    paused: 'Fasilədə',
    update_available: 'Yeniləmə var',
    pause: 'Fasilə',
    resume: 'Davam et',
    cancel: 'Ləğv et',
    update: 'Yenilə',
    delete: 'Sil',
    download_needs_internet: 'Yükləmə üçün internet lazımdır',
    free_storage: 'Boş yaddaş: {free}',
    storage_ready: 'Yaddaş hazırdır',
    suggest_download: '{country} ərazisindəsiniz. Oflayn xəritəni yükləyəsiniz?',
    dismiss: 'Bağla',
    offline_pack_coming_soon: 'Oflayn paket tezliklə olacaq',
    atms_available_offline: 'Oflayn istifadə üçün {count} bankomat',
    atms_downloaded: '{count} bankomat · Yüklənib ({quality})',
    atms_update_available: '{count} bankomat · Yeniləmə mövcuddur',
    only_aze_tur_available: 'Hazırda yalnız Azərbaycan və Türkiyə paketləri mövcuddur.',
    verifying_checksum: 'Yoxlama cəmi təsdiqlənir… ',

    unit_m: 'm',
    unit_km: 'km',
    unit_min: 'dəq',
    unit_h: 's',
  },

  ru: {
    status_online: 'Онлайн',
    status_offline: 'Офлайн',
    status_test_gps: 'Тест GPS',
    filters: 'Фильтры',
    menu: 'Меню',
    tap_map: 'Нажмите на карту',
    area_not_downloaded: 'Регион не скачан',
    loading_atms: 'Загрузка банкоматов…',
    loading_map: 'Загрузка карты…',
    gps_requires_https: 'Для GPS требуется HTTPS или localhost',

    set_location: 'Указать точку',
    my_location: 'Моё место',
    list: 'Список',
    route: 'Маршрут',
    clear_route: 'Сбросить маршрут',
    finding_route: 'Построение маршрута…',
    finding_atms: 'Поиск банкоматов…',
    atms_within_dock: '{count} банкоматов · {radius} {unit}',
    atms_within_list: '{count} в радиусе {radius} {unit}',
    retry: 'Повторить',
    show_more: 'Показать ещё ({remaining})',
    search_error_generic: 'Не удалось выполнить поиск.',
    searching: 'Поиск…',
    searched_within: 'Поиск в радиусе {radius} {unit}',

    filters_title: 'Фильтры',
    filters_subtitle: 'Радиус, режим работы и банк',
    search_radius: 'Радиус',
    radius_auto: 'Авто (15 ближайших)',
    availability: 'Режим работы',
    only_24h: 'Только 24/7',
    bank: 'Банк',
    all_banks: 'Все банки',
    reset: 'Сбросить',
    apply: 'Применить',
    close: 'Закрыть',
    hours_unknown: 'Часы неизвестны',
    hours_24h: '24/7',
    cash_in: 'Приём наличных',
    unknown_bank: 'Неизвестный банк',
    nearest_atms: 'Ближайшие банкоматы',
    no_atms_within: 'Нет банкоматов в радиусе {radius} {unit}',
    no_atm_data_yet: 'Для этого района пока нет данных о банкоматах',
    no_offline_data: 'Нет офлайн-данных для этого района',
    data_note: 'Данные OpenStreetMap — могут быть неполными или устаревшими.',

    route_walk: '{dist} · {time} пешком',
    route_offline_metrics: '{dist} · ~{time} ({compass})',
    route_online_note: 'Пеший маршрут через Valhalla (OpenStreetMap)',
    route_offline_note: 'Офлайн: только направление по прямой',

    gps_err_insecure: 'Для GPS требуется HTTPS или localhost',
    gps_err_denied: 'Доступ к геолокации запрещён в настройках браузера',
    gps_err_unavailable: 'Геолокация недоступна (проверьте настройки геолокации ОС)',
    gps_err_timeout: 'Время ожидания геолокации истекло — повторите или укажите точку',
    gps_requesting: 'Запрос реального GPS…',
    gps_using_real: 'Расстояния от вашего реального GPS:',
    gps_using_test: 'Расстояния от тестовой точки (перетащите метку):',
    cache_cleared: 'Кэш очищен.',
    gps_finding: 'Определение местоположения…',

    tools_title: 'Меню и Инструменты',
    tools_subtitle: 'GPS, настройки и офлайн-карты',
    settings_title: 'Настройки',
    theme_label: 'Тема',
    language_label: 'Язык',
    theme_swiss: 'Швейцарская',
    theme_night: 'Ночная',
    theme_daylight: 'Дневная',
    theme_sand: 'Песчаная',
    use_real_gps: 'Реальный GPS',
    offline_maps: 'Офлайн-карты',
    clear_atm_cache: 'Очистить кэш',
    debug_info: 'Отладка',
    dbg_mode: 'Режим',
    dbg_ref: 'Координаты',
    dbg_radius: 'Радиус',
    dbg_total: 'Загружено',
    dbg_inside: 'В радиусе',
    dbg_tiles: 'Тайлы',
    dbg_ms: 'Время',
    dbg_source: 'Источник',

    offline_subtitle: 'Карты стран и пакеты банкоматов',
    offline_needs_https: 'Для офлайн-пакетов нужен HTTPS или localhost',
    world_overlay_on: 'Слой стран: ВКЛ',
    world_overlay_off: 'Слой стран: ВЫКЛ',
    storage_checking: 'Память: проверка…',
    storage_used: 'Занято: {used}',
    storage_used_of: 'Занято: {used} / {quota}',
    search_countries: 'Поиск страны…',
    no_matching_countries: 'Подходящих стран нет.',
    delete_all: 'Удалить все',
    coming_soon: 'Скоро',
    soon_short: 'Скоро',
    download: 'Скачать',
    downloaded: 'Скачано',
    paused: 'Пауза',
    update_available: 'Доступно обновление',
    pause: 'Пауза',
    resume: 'Продолжить',
    cancel: 'Отмена',
    update: 'Обновить',
    delete: 'Удалить',
    download_needs_internet: 'Для загрузки нужен интернет',
    free_storage: 'Свободно: {free}',
    storage_ready: 'Память готова',
    suggest_download: 'Вы в стране {country}. Скачать офлайн-карту?',
    dismiss: 'Скрыть',
    offline_pack_coming_soon: 'Офлайн-пакет скоро появится',
    atms_available_offline: '{count} банкоматов доступны офлайн',
    atms_downloaded: '{count} банкоматов · Скачано ({quality})',
    atms_update_available: '{count} банкоматов · Есть обновление',
    only_aze_tur_available: 'Сейчас доступны только пакеты Азербайджана и Турции.',
    verifying_checksum: 'Проверка контрольной суммы… ',

    unit_m: 'м',
    unit_km: 'км',
    unit_min: 'мин',
    unit_h: 'ч',
  },
};

export function normalizeLang(lang) {
  return SUPPORTED_LANGS.includes(lang) ? lang : 'en';
}

export function normalizeTheme(theme) {
  return SUPPORTED_THEMES.includes(theme) ? theme : 'swiss';
}

export function t(lang, key, params = {}) {
  const dict = TRANSLATIONS[normalizeLang(lang)] || TRANSLATIONS.en;
  let template = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  for (const [k, v] of Object.entries(params)) {
    template = template.replaceAll(`{${k}}`, String(v));
  }
  return template;
}

export function formatDistanceLocalized(meters, lang = 'en') {
  if (meters < 1000) {
    return `${Math.round(meters)} ${t(lang, 'unit_m')}`;
  }
  return `${(meters / 1000).toFixed(1)} ${t(lang, 'unit_km')}`;
}

export function formatWalkTimeLocalized(seconds, lang = 'en') {
  const mins = Math.round(seconds / 60);
  const minUnit = t(lang, 'unit_min');
  const hUnit = t(lang, 'unit_h');
  if (mins < 1) return `< 1 ${minUnit}`;
  if (mins < 60) return `${mins} ${minUnit}`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} ${hUnit} ${m} ${minUnit}` : `${h} ${hUnit}`;
}

export function loadPrefs(storage = globalThis.localStorage) {
  const defaults = { theme: 'swiss', lang: 'en' };
  if (!storage || typeof storage.getItem !== 'function') return defaults;
  try {
    const raw = storage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      theme: normalizeTheme(parsed?.theme),
      lang: normalizeLang(parsed?.lang),
    };
  } catch {
    return defaults;
  }
}

export function savePrefs(patch, storage = globalThis.localStorage) {
  const current = loadPrefs(storage);
  const next = {
    theme: patch?.theme !== undefined ? normalizeTheme(patch.theme) : current.theme,
    lang: patch?.lang !== undefined ? normalizeLang(patch.lang) : current.lang,
  };
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota / privacy mode storage errors.
    }
  }
  return next;
}
