// The page is the hive (main.ts), or with ?flowers the flower lab (flowerLab.ts): only the one is loaded.
if (new URLSearchParams(location.search).has('flowers')) void import('./flowerLab');
else void import('./main');
