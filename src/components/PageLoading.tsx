import s from "./PageLoading.module.css";

// What a page shows in the main column the moment you click to it, while
// the server renders the real one (the loading.tsx files under (app) use
// it). Without it a click left the old page frozen until the new one had
// come back from the server. The rail, dock and top bar stay as they are;
// only the column below them is a placeholder: the page's heading and a
// card of rows, in the app's own surfaces.
export default function PageLoading() {
  return (
    <div className={s.page} role="status" aria-busy="true" aria-label="Loading">
      <div className={s.head}>
        <span className={`${s.bar} ${s.title}`} />
        <span className={`${s.bar} ${s.sub}`} />
      </div>
      <div className={s.card}>
        {[0.62, 0.84, 0.48, 0.74, 0.56].map((w, i) => (
          <div className={s.row} key={i}>
            <span className={s.dot} />
            <span className={s.bar} style={{ width: `${w * 100}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}
