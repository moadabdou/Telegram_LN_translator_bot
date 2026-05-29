/* ==========================================================================
   📚 Antigravity LN Reader - Application Engine
   ========================================================================== */

// State Management
const state = {
  books: [],
  currentBook: null,
  epubBook: null,
  rendition: null,
  displayedCfi: null,
  toc: [],
  
  // Settings (stored in localStorage)
  settings: {
    theme: localStorage.getItem('ln-theme') || 'dark',
    fontSize: parseInt(localStorage.getItem('ln-font-size')) || 110, // percentage
    fontFamily: localStorage.getItem('ln-font-family') || "Merriweather, Georgia, serif",
    lineHeight: parseFloat(localStorage.getItem('ln-line-height')) || 1.7,
    bookmarks: JSON.parse(localStorage.getItem('ln-bookmarks')) || {} // book.filename -> [cfis]
  }
};

// UI Selectors
const DOM = {
  libraryView: document.getElementById('library-view'),
  readerView: document.getElementById('reader-view'),
  booksGrid: document.getElementById('books-grid'),
  totalBooksCount: document.getElementById('total-books-count'),
  librarySearch: document.getElementById('library-search'),
  
  // Reader Header
  backToLibraryBtn: document.getElementById('back-to-library-btn'),
  readerBookTitle: document.getElementById('reader-book-title'),
  readerChapterTitle: document.getElementById('reader-chapter-title'),
  tocToggleBtn: document.getElementById('toc-toggle-btn'),
  bookmarksBtn: document.getElementById('bookmarks-btn'),
  settingsToggleBtn: document.getElementById('settings-toggle-btn'),
  fullscreenBtn: document.getElementById('fullscreen-btn'),
  
  // Sidebar TOC
  tocSidebar: document.getElementById('toc-sidebar'),
  closeTocBtn: document.getElementById('close-toc-btn'),
  tocList: document.getElementById('toc-list'),
  
  // Settings Panel
  settingsPanel: document.getElementById('settings-panel'),
  fontDecBtn: document.getElementById('font-dec-btn'),
  fontIncBtn: document.getElementById('font-inc-btn'),
  fontSizeVal: document.getElementById('font-size-val'),
  fontFamilySelect: document.getElementById('font-family-select'),
  
  // Reader Controls & Viewer
  viewer: document.getElementById('viewer'),
  prevPageBtn: document.getElementById('prev-page-btn'),
  nextPageBtn: document.getElementById('next-page-btn'),
  progressSlider: document.getElementById('progress-slider'),
  progressPercentage: document.getElementById('progress-percentage'),
  progressLocation: document.getElementById('progress-location')
};

// Gradient covers array for premium card visuals
const coverGradients = [
  'linear-gradient(135deg, rgba(99, 102, 241, 0.2) 0%, rgba(139, 92, 246, 0.3) 100%)',
  'linear-gradient(135deg, rgba(236, 72, 153, 0.2) 0%, rgba(239, 68, 68, 0.3) 100%)',
  'linear-gradient(135deg, rgba(16, 185, 129, 0.2) 0%, rgba(59, 130, 246, 0.3) 100%)',
  'linear-gradient(135deg, rgba(245, 158, 11, 0.2) 0%, rgba(236, 72, 153, 0.3) 100%)',
  'linear-gradient(135deg, rgba(6, 182, 212, 0.2) 0%, rgba(99, 102, 241, 0.3) 100%)'
];

// Emojis for book covers matching standard novel themes
const coverEmojis = ['📖', '🏰', '⚔️', '🪄', '🐉', '🔮', '💀', '👻', '🩸', '🕸️'];

/* ==========================================================================
   🚀 Core Functions
   ========================================================================== */

// Initialize Application
async function init() {
  lucide.createIcons();
  applyGlobalTheme(state.settings.theme);
  setupEventListeners();
  await loadLibrary();
}

// Fetch available EPUBs from the local backend
async function loadLibrary() {
  try {
    const response = await fetch('/api/books');
    if (!response.ok) throw new Error('Failed to fetch library.');
    
    const data = await response.json();
    state.books = data.books || [];
    
    renderLibrary();
  } catch (error) {
    console.error('Error loading library:', error);
    DOM.booksGrid.innerHTML = `
      <div class="empty-state">
        <p style="color: #ef4444;">❌ Failed to scan books directory.</p>
        <p>Ensure the backend Node server is running and the "LNs" folder contains valid .epub files.</p>
      </div>
    `;
  }
}

// Render Book Cards on Shelf
function renderLibrary(filteredBooks = null) {
  const booksToRender = filteredBooks || state.books;
  
  DOM.totalBooksCount.textContent = state.books.length;
  
  if (booksToRender.length === 0) {
    DOM.booksGrid.innerHTML = `
      <div class="empty-state">
        <i data-lucide="book-x" style="width: 48px; height: 48px; color: var(--text-muted);"></i>
        <h3>No EPUBs Found</h3>
        <p>Add .epub files to your <code>LNs/</code> directory to start reading!</p>
      </div>
    `;
    lucide.createIcons();
    return;
  }
  
  DOM.booksGrid.innerHTML = '';
  
  booksToRender.forEach((book, idx) => {
    // Generate deterministic aesthetics based on filename hash
    const hash = book.filename.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    const gradient = coverGradients[hash % coverGradients.length];
    const emoji = coverEmojis[hash % coverEmojis.length];
    
    // Retrieve progress
    const progressKey = `ln-progress-${book.filename}`;
    const progressData = JSON.parse(localStorage.getItem(progressKey)) || null;
    const percentage = progressData ? (progressData.percent * 100).toFixed(0) : 0;
    
    const card = document.createElement('div');
    card.className = 'book-card';
    card.innerHTML = `
      <div class="book-cover" style="background: ${gradient}">
        <div class="cover-bg-mesh"></div>
        <div class="cover-emoji">${emoji}</div>
        <span class="book-badge">${book.sizeMB} MB</span>
      </div>
      <div class="book-details">
        <h4 class="book-card-title" title="${book.title}">${book.title}</h4>
        <div class="book-meta">
          <span>EPUB Format</span>
          <span>${percentage > 0 ? `Progress: ${percentage}%` : 'New'}</span>
        </div>
        ${percentage > 0 ? `
        <div class="card-progress-container">
          <div class="card-progress-bar">
            <div class="card-progress-fill" style="width: ${percentage}%"></div>
          </div>
          <div class="card-progress-text">
            <span>Last read ${new Date(progressData.timestamp).toLocaleDateString()}</span>
          </div>
        </div>
        ` : ''}
        <button class="book-card-action">
          <i data-lucide="book-open" style="width: 16px; height: 16px;"></i>
          <span>${percentage > 0 ? 'Resume Reading' : 'Start Reading'}</span>
        </button>
      </div>
    `;
    
    // Clicking card opens the book
    card.addEventListener('click', () => openBook(book));
    DOM.booksGrid.appendChild(card);
  });
  
  lucide.createIcons();
}

/* ==========================================================================
   📖 Reader View & EpubJS Engine
   ========================================================================== */

// Open reader view and initialize EpubJS
async function openBook(bookData) {
  state.currentBook = bookData;
  DOM.readerBookTitle.textContent = bookData.title;
  DOM.readerChapterTitle.textContent = 'Opening novel...';
  
  // Transition Screens
  DOM.libraryView.classList.add('hidden');
  DOM.readerView.classList.remove('hidden');
  
  // Clear previous viewer elements if any
  DOM.viewer.innerHTML = `<div class="loading-state" style="border: none;"><div class="spinner"></div><p>Rendering book pages...</p></div>`;
  
  try {
    // 1. Initialize Book
    state.epubBook = ePub(bookData.url);
    
    // 2. Setup Rendition
    state.rendition = state.epubBook.renderTo("viewer", {
      width: "100%",
      height: "100%",
      spread: "none",
      flow: "paginated"
    });
    
    // 3. Load bookmarks / state
    const progressKey = `ln-progress-${bookData.filename}`;
    const savedProgress = JSON.parse(localStorage.getItem(progressKey));
    let initialCfi = savedProgress ? savedProgress.cfi : undefined;
    
    // 4. Render the book
    DOM.viewer.innerHTML = ''; // Remove spinner
    await state.rendition.display(initialCfi);
    
    // 5. Setup themes, fonts, margins
    applyReaderThemeAndTypography();
    
    // 6. Generate locations for precise progress tracking
    // For large EPUBs, generating locations asynchronously is best
    state.epubBook.ready.then(() => {
      return state.epubBook.locations.generate(1024);
    }).then(() => {
      updateProgressUI();
    });
    
    // 7. Extract Table of Contents
    const navigation = await state.epubBook.loaded.navigation;
    state.toc = navigation.toc || [];
    renderTOC();
    
    // 8. Event listeners for page changes
    state.rendition.on("relocated", onRelocated);
    
    // 9. Attach keyboard arrow hotkeys inside iframe
    state.rendition.on("keyup", handleIframeKeyEvents);
    
    // Update active state of bookmarks
    updateBookmarkIconState();
    
  } catch (error) {
    console.error('Error rendering EPUB:', error);
    DOM.viewer.innerHTML = `
      <div class="empty-state" style="border: none;">
        <i data-lucide="alert-triangle" style="width: 48px; height: 48px; color: #ef4444;"></i>
        <h3>Failed to Open EPUB</h3>
        <p>This EPUB file could not be parsed. It may be corrupted or use unsupported features.</p>
        <button onclick="closeReader()" class="action-btn" style="margin-top: 1rem;">Back to Library</button>
      </div>
    `;
    lucide.createIcons();
  }
}

// Save reading state and return to shelf
function closeReader() {
  if (state.rendition) {
    state.rendition.destroy();
    state.rendition = null;
  }
  state.epubBook = null;
  state.currentBook = null;
  
  DOM.readerView.classList.add('hidden');
  DOM.libraryView.classList.remove('hidden');
  
  // Refresh shelf to show updated progress bars
  loadLibrary();
}

// Triggered when reader navigates to a new page
function onRelocated(location) {
  state.displayedCfi = location.start.cfi;
  
  // Update saved progress in localStorage
  if (state.currentBook) {
    const percent = state.epubBook.locations.percentageFromCfi(state.displayedCfi) || 0;
    const progressKey = `ln-progress-${state.currentBook.filename}`;
    
    localStorage.setItem(progressKey, JSON.stringify({
      cfi: state.displayedCfi,
      percent: percent,
      timestamp: Date.now()
    }));
  }
  
  // Update chapter title in UI
  let chapterTitle = 'Chapter';
  if (state.toc.length > 0 && state.epubBook) {
    const currentChapter = findActiveChapter(state.displayedCfi, state.toc);
    if (currentChapter) {
      chapterTitle = currentChapter.label.trim();
      // Highlight chapter in sidebar TOC list
      highlightActiveChapterInSidebar(currentChapter.href);
    }
  }
  DOM.readerChapterTitle.textContent = chapterTitle;
  
  // Update progress sliders & bookmarks UI
  updateProgressUI();
  updateBookmarkIconState();
}

// Helper to determine active chapter based on CFI
function findActiveChapter(cfi, tocItems) {
  // Simple heuristics to match active chapter
  let match = null;
  
  // We can ask the epub book spine to identify the item
  const item = state.epubBook.spine.get(cfi);
  if (item && item.href) {
    // Find inside TOC list matching href
    match = findTocItemByHref(item.href, tocItems);
  }
  return match;
}

function findTocItemByHref(href, items) {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    // Clean hrefs to match base parts (avoid query strings/hashes if needed)
    if (href.includes(item.href) || item.href.includes(href)) {
      return item;
    }
    if (item.subitems && item.subitems.length > 0) {
      const submatch = findTocItemByHref(href, item.subitems);
      if (submatch) return submatch;
    }
  }
  return null;
}

// Generate the Table of Contents Sidebar items
function renderTOC() {
  DOM.tocList.innerHTML = '';
  
  if (state.toc.length === 0) {
    DOM.tocList.innerHTML = `<p class="subtitle" style="padding: 1.5rem; text-align: center;">No chapter table of contents found.</p>`;
    return;
  }
  
  const addItems = (items, container, depth = 0) => {
    items.forEach(item => {
      const btn = document.createElement('button');
      btn.className = 'toc-item';
      btn.style.paddingLeft = `${1 + depth * 0.75}rem`;
      btn.textContent = item.label.trim();
      btn.dataset.href = item.href;
      
      btn.addEventListener('click', () => {
        state.rendition.display(item.href);
        DOM.tocSidebar.classList.remove('active'); // Close TOC drawer
      });
      
      container.appendChild(btn);
      
      if (item.subitems && item.subitems.length > 0) {
        addItems(item.subitems, container, depth + 1);
      }
    });
  };
  
  addItems(state.toc, DOM.tocList);
}

function highlightActiveChapterInSidebar(href) {
  const items = DOM.tocList.querySelectorAll('.toc-item');
  items.forEach(item => {
    if (href.includes(item.dataset.href) || item.dataset.href.includes(href)) {
      item.classList.add('active');
      // Scroll into view inside sidebar if not visible
      item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else {
      item.classList.remove('active');
    }
  });
}

// Update Location Details on Footer
function updateProgressUI() {
  if (!state.epubBook || !state.rendition) return;
  
  const location = state.rendition.currentLocation();
  if (location && location.start) {
    const percent = state.epubBook.locations.percentageFromCfi(location.start.cfi) || 0;
    const progressVal = (percent * 100).toFixed(1);
    
    DOM.progressSlider.value = progressVal;
    DOM.progressPercentage.textContent = `${progressVal}% read`;
    
    if (location.start.displayed) {
      DOM.progressLocation.textContent = `Page ${location.start.displayed.page} of ${location.start.displayed.total}`;
    } else {
      DOM.progressLocation.textContent = `Location ${location.start.position || 'N/A'}`;
    }
  }
}

/* ==========================================================================
   🎨 Styles, Fonts & Customization Managers
   ========================================================================== */

function applyGlobalTheme(themeName) {
  document.body.className = `theme-${themeName}`;
}

// Re-registers and applies styles inside epubjs iframe container to match app theme
function applyReaderThemeAndTypography() {
  if (!state.rendition) return;
  
  // Sync page variables
  DOM.fontSizeVal.textContent = `${state.settings.fontSize}%`;
  DOM.fontFamilySelect.value = state.settings.fontFamily;
  
  // Highlight active spacing btn
  const spacingBtns = document.querySelectorAll('.spacing-btn');
  spacingBtns.forEach(btn => {
    if (parseFloat(btn.dataset.spacing) === state.settings.lineHeight) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  // Theme values mapping
  const themes = {
    dark: { bg: '#090d16', text: '#cbd5e1', accent: '#8b5cf6', h: '#f8fafc', p: '#94a3b8' },
    sepia: { bg: '#f5ecd6', text: '#433422', accent: '#b45309', h: '#322517', p: '#5c4033' },
    light: { bg: '#ffffff', text: '#1e293b', accent: '#4f46e5', h: '#0f172a', p: '#334155' }
  };
  
  const current = themes[state.settings.theme];
  
  // Apply theme styling dynamically to rendition iframe
  state.rendition.themes.register(state.settings.theme, {
    'body': {
      'background-color': `${current.bg} !important`,
      'color': `${current.text} !important`,
      'font-family': `${state.settings.fontFamily} !important`,
      'line-height': `${state.settings.lineHeight} !important`,
      'font-size': `${state.settings.fontSize}% !important`,
      'padding': '0 40px !important'
    },
    'p': {
      'color': `${current.text} !important`,
      'line-height': `${state.settings.lineHeight} !important`,
      'margin-bottom': '1.25em !important',
      'font-size': '1.05em !important'
    },
    'h1, h2, h3, h4, h5, h6': {
      'color': `${current.h} !important`,
      'font-family': "'Outfit', sans-serif !important",
      'font-weight': '600 !important',
      'margin-top': '1.5em !important',
      'margin-bottom': '0.75em !important'
    },
    'a': {
      'color': `${current.accent} !important`,
      'text-decoration': 'none !important'
    }
  });
  
  state.rendition.themes.select(state.settings.theme);
}

// Adjust font size scaling
function adjustFontSize(delta) {
  let newSize = state.settings.fontSize + delta;
  if (newSize < 70) newSize = 70;
  if (newSize > 250) newSize = 250;
  
  state.settings.fontSize = newSize;
  localStorage.setItem('ln-font-size', newSize);
  
  applyReaderThemeAndTypography();
}

// Toggle Bookmarks on Current Page
function toggleBookmark() {
  if (!state.currentBook || !state.displayedCfi) return;
  
  const bookFile = state.currentBook.filename;
  if (!state.settings.bookmarks[bookFile]) {
    state.settings.bookmarks[bookFile] = [];
  }
  
  const bookBookmarks = state.settings.bookmarks[bookFile];
  const index = bookBookmarks.indexOf(state.displayedCfi);
  
  if (index >= 0) {
    // Remove bookmark
    bookBookmarks.splice(index, 1);
  } else {
    // Add bookmark
    bookBookmarks.push(state.displayedCfi);
  }
  
  localStorage.setItem('ln-bookmarks', JSON.stringify(state.settings.bookmarks));
  updateBookmarkIconState();
}

function updateBookmarkIconState() {
  if (!state.currentBook || !state.displayedCfi) return;
  
  const bookFile = state.currentBook.filename;
  const bookBookmarks = state.settings.bookmarks[bookFile] || [];
  const isBookmarked = bookBookmarks.includes(state.displayedCfi);
  
  if (isBookmarked) {
    DOM.bookmarksBtn.classList.add('active');
    DOM.bookmarksBtn.style.color = 'var(--accent-color)';
    DOM.bookmarksBtn.innerHTML = `<i data-lucide="bookmark-check"></i>`;
  } else {
    DOM.bookmarksBtn.classList.remove('active');
    DOM.bookmarksBtn.style.color = '';
    DOM.bookmarksBtn.innerHTML = `<i data-lucide="bookmark"></i>`;
  }
  lucide.createIcons();
}

/* ==========================================================================
   🎛️ Event Handlers & Subscriptions
   ========================================================================== */

function setupEventListeners() {
  // Library Search
  DOM.librarySearch.addEventListener('input', (e) => {
    const term = e.target.value.toLowerCase();
    const filtered = state.books.filter(book => 
      book.title.toLowerCase().includes(term) || book.filename.toLowerCase().includes(term)
    );
    renderLibrary(filtered);
  });
  
  // Close / Back Navigation
  DOM.backToLibraryBtn.addEventListener('click', closeReader);
  
  // Page Turn Controls
  DOM.prevPageBtn.addEventListener('click', () => {
    if (state.rendition) state.rendition.prev();
  });
  DOM.nextPageBtn.addEventListener('click', () => {
    if (state.rendition) state.rendition.next();
  });
  
  // Keyboard Hotkeys on main window
  window.addEventListener('keyup', (e) => {
    if (!state.rendition) return;
    if (e.key === 'ArrowLeft') state.rendition.prev();
    if (e.key === 'ArrowRight') state.rendition.next();
  });
  
  // Sidebars and Panels Toggles
  DOM.tocToggleBtn.addEventListener('click', () => {
    DOM.tocSidebar.classList.toggle('active');
  });
  
  DOM.closeTocBtn.addEventListener('click', () => {
    DOM.tocSidebar.classList.remove('active');
  });
  
  DOM.settingsToggleBtn.addEventListener('click', () => {
    DOM.settingsPanel.classList.toggle('hidden');
  });
  
  // Close popups on click outside
  document.addEventListener('click', (e) => {
    if (!DOM.settingsToggleBtn.contains(e.target) && !DOM.settingsPanel.contains(e.target)) {
      DOM.settingsPanel.classList.add('hidden');
    }
  });
  
  // Fullscreen Mode
  DOM.fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(err => {
        console.error('Error enabling fullscreen:', err);
      });
      DOM.fullscreenBtn.innerHTML = `<i data-lucide="minimize-2"></i>`;
    } else {
      document.exitFullscreen();
      DOM.fullscreenBtn.innerHTML = `<i data-lucide="maximize-2"></i>`;
    }
    lucide.createIcons();
  });
  
  // Font Controls
  DOM.fontDecBtn.addEventListener('click', () => adjustFontSize(-10));
  DOM.fontIncBtn.addEventListener('click', () => adjustFontSize(10));
  
  DOM.fontFamilySelect.addEventListener('change', (e) => {
    state.settings.fontFamily = e.target.value;
    localStorage.setItem('ln-font-family', state.settings.fontFamily);
    applyReaderThemeAndTypography();
  });
  
  // Line spacing selector
  const spacingBtns = document.querySelectorAll('.spacing-btn');
  spacingBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      state.settings.lineHeight = parseFloat(e.target.dataset.spacing);
      localStorage.setItem('ln-line-height', state.settings.lineHeight);
      applyReaderThemeAndTypography();
    });
  });
  
  // Themes Selector
  const themeBtns = document.querySelectorAll('.theme-btn');
  themeBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      const targetTheme = e.target.dataset.theme;
      
      themeBtns.forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      
      state.settings.theme = targetTheme;
      localStorage.setItem('ln-theme', targetTheme);
      
      // Apply theme globally and inside epub iframe
      applyGlobalTheme(targetTheme);
      applyReaderThemeAndTypography();
    });
  });
  
  // Bookmarks Toggle
  DOM.bookmarksBtn.addEventListener('click', toggleBookmark);
  
  // Slider dragging navigation
  DOM.progressSlider.addEventListener('change', (e) => {
    if (!state.epubBook || !state.rendition) return;
    
    const val = parseFloat(e.target.value) / 100;
    const cfi = state.epubBook.locations.cfiFromPercentage(val);
    if (cfi) {
      state.rendition.display(cfi);
    }
  });
}

// Handle keys inside epub iframe
function handleIframeKeyEvents(e) {
  if (e.key === 'ArrowLeft') state.rendition.prev();
  if (e.key === 'ArrowRight') state.rendition.next();
  // Close TOC or Settings panels on reader click
  DOM.settingsPanel.classList.add('hidden');
}

// Start app
window.addEventListener('DOMContentLoaded', init);
