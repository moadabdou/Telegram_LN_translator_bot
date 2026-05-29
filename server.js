const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Directories
const PUBLIC_DIR = path.join(__dirname, 'public');
const LNS_DIR = path.join(__dirname, 'LNs');

// Ensure LNs directory exists
if (!fs.existsSync(LNS_DIR)) {
  fs.mkdirSync(LNS_DIR);
}

// Serve public static files
app.use(express.static(PUBLIC_DIR));

// Serve EPUB files from LNs directory
app.use('/books', express.static(LNS_DIR, {
  setHeaders: (res, filePath) => {
    // Add CORS headers so epub.js can fetch local books if needed
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
  }
}));

// API to list all available EPUB books
app.get('/api/books', (req, res) => {
  try {
    fs.readdir(LNS_DIR, (err, files) => {
      if (err) {
        console.error('Error reading LNs directory:', err);
        return res.status(500).json({ error: 'Failed to read books directory' });
      }

      const epubFiles = files
        .filter(file => file.toLowerCase().endsWith('.epub'))
        .map(file => {
          const filePath = path.join(LNS_DIR, file);
          const stats = fs.statSync(filePath);
          
          // Formulate a user-friendly title
          // e.g. "My House of Horrors (1-1211_ (Z-Library).epub" -> "My House of Horrors (1-1211)"
          let title = file.replace(/\.epub$/i, '');
          title = title.replace(/_\s*\(Z-Library\)/gi, '')
                       .replace(/\(Z-Library\)/gi, '')
                       .replace(/_\s*/g, ' ')
                       .trim();

          return {
            filename: file,
            title: title,
            sizeMB: (stats.size / (1024 * 1024)).toFixed(2),
            url: `/books/${encodeURIComponent(file)}`,
            addedAt: stats.birthtime
          };
        });

      res.json({ books: epubFiles });
    });
  } catch (error) {
    console.error('API Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Serve the SPA frontend for all other routes
app.use((req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`==================================================`);
  console.log(`📚 LN Reader Server is running!`);
  console.log(`   Local URL: http://localhost:${PORT}`);
  console.log(`==================================================`);
});
