# 📚 Antigravity Web EPUB Reader

A custom-built, modern, and aesthetically stunning Web EPUB Reader has been created directly in your `ln_translator` workspace! It allows you to comfortably read **"My House of Horrors"** and any other EPUB files you add to your library.

---

## ✨ Features

- 🌌 **Premium Dark UI**: Built with a sleek modern dark mode featuring elegant radial ambient background glows and glassmorphism.
- 📖 **Distraction-Free Reader**: An optimized reading view that keeps text margins at a highly readable standard (`800px` max-width).
- 🎨 **Reading Customization**:
  - **Themes**: Switch between Sleek Dark, Warm Sepia, and Clean Light reading canvases.
  - **Fonts**: Choose between elegant Serif (*Merriweather*), modern Sans-Serif (*Outfit*), or a *Dyslexic-Friendly* typeface.
  - **Font Size**: Scale text from `70%` to `250%` dynamically.
  - **Spacing**: Set line heights to Tight, Comfortable, or Loose.
- 🗂️ **Sidebar Chapters Drawer**: Seamless navigation through the novel's Table of Contents.
- 📈 **Progress Syncing**: Saves your exact page location (using EPUB CFI standard) and percentage read in your browser's local storage. Reopening a book immediately resumes where you left off.
- ⌨️ **Keyboard Support**: Navigate naturally using the **Left Arrow** (previous page) and **Right Arrow** (next page) keys.
- 🔖 **Bookmark System**: Flag pages to save them.

---

## 🛠️ Project Structure

The project has been organized with a modular, lightweight structure:

```
ln_translator/
├── LNs/
│   └── My House of Horrors (1-1211_ (Z-Library).epub   <-- Your Novel File
├── public/                                             <-- Web App Assets
│   ├── index.html                                      <-- Core Layout & Panels
│   ├── style.css                                       <-- Premium CSS & Themes
│   └── app.js                                          <-- Client controller & EpubJS
├── server.js                                           <-- Node/Express static files server
├── package.json                                        <-- Server launch script & dependencies
└── README.md                                           <-- This Guide
```

---

## 🚀 How to Start Reading

A lightweight Express server is **already running** in the background of your terminal! 

Simply follow these steps to open it:

1. **Open your web browser** and navigate to:
   👉 **[http://localhost:3000](http://localhost:3000)**

2. **Select the book**: You will see **"My House of Horrors"** sitting on your glowing glass library shelf.
3. **Click "Start Reading"**: The reader will initialize the EPUB file and render the text in seconds.

### Controls Cheat Sheet

| Action | Control | Keyboard Hotkey |
| :--- | :--- | :--- |
| **Next Page** | Right Floating Arrow / Bottom Slider | `Right Arrow` |
| **Previous Page** | Left Floating Arrow | `Left Arrow` |
| **Chapters Table of Contents** | Top-Right Menu Icon (`≡`) | - |
| **Bookmark Page** | Top-Right Bookmark Icon (`🔖`) | - |
| **Adjust Font / Theme** | Top-Right Slider Icon (`⚙️`) | - |
| **Toggle Fullscreen** | Top-Right Maximize Icon (`⛶`) | - |
| **Back to Library Shelf** | Top-Left "Library" Button | - |

---

💡 **Adding More Books:** 
Want to read more Light Novels? Simply drop any `.epub` files into the `LNs/` folder in your project workspace. The web server scans the directory dynamically; just refresh your browser, and the new titles will automatically appear on your library shelf!
