/* Which Python package turns which kind of source into text, before cleaning and chunking. Explained, not run: the
   packages are Python and this page runs in the browser. */

const ROWS: [string, string, string][] = [
  [
    'PDFs made from a word processor (a text layer you can select)',
    'pypdf',
    'Pure Python and simple. Reads the text layer page by page; tables and columns come out as loose lines.',
  ],
  [
    'PDFs where speed, layout or images matter',
    'PyMuPDF',
    'Fast, and gives each block of text with its position, so columns, headers and footers can be told apart.',
  ],
  [
    'Tables inside PDFs',
    'pdfplumber',
    'Knows where every character sits, so it can rebuild a table as rows and columns instead of a run of numbers.',
  ],
  [
    'Many formats in one pipeline: PDF, Word, PowerPoint, HTML, email',
    'unstructured',
    'partition() returns typed elements (Title, NarrativeText, ListItem, Table, Header, Footer), so you can chunk by title and drop headers and footers by type.',
  ],
  [
    'Complex layouts: reading order, multi-column pages, tables to keep',
    'Docling',
    'Uses layout models to recover reading order and tables, and exports Markdown or JSON whose headings make section chunking easy.',
  ],
  [
    'Scanned pages and photos of documents',
    'OCR: pytesseract, or a hosted document service',
    'There is no text layer, so the characters must be recognised. Check its quality before indexing.',
  ],
  [
    'Word and PowerPoint files',
    'python-docx, python-pptx',
    'Read paragraphs, headings, tables and slide text with their styles.',
  ],
  [
    'Web pages',
    'BeautifulSoup, or trafilatura for the main text',
    'BeautifulSoup selects the elements you name; trafilatura keeps the article and drops navigation, adverts and footers.',
  ],
  [
    'Spreadsheets and CSV',
    'pandas (openpyxl for .xlsx)',
    'Rows are records, not prose: keep each row with its column names, or query the table instead of embedding it.',
  ],
];

export default function Extraction() {
  return (
    <section className="card" id="extraction" style={{ marginTop: '18px' }}>
      <h2 style={{ marginTop: 0 }}>Getting the text out: which package for which source</h2>
      <p>
        Retrieval starts before chunking. The extractor decides whether headings survive (which section chunking needs),
        whether tables stay tables, and how much of the page’s furniture comes along. Choose it from the source’s format
        and what must be kept.
      </p>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Source</th>
              <th>Python package</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([source, pkg, why]) => (
              <tr key={source}>
                <td>{source}</td>
                <td>
                  <b>{pkg}</b>
                </td>
                <td className="small">{why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">
        LangChain and LlamaIndex wrap most of these as document loaders. In Databricks, the{' '}
        <code>ai_parse_document</code> SQL function parses PDFs, images and Office files stored in a Unity Catalog
        volume. The <a href="/search-pipeline">search pipeline lab</a> extracts every format with Azure Content
        Understanding instead.
      </p>
    </section>
  );
}
