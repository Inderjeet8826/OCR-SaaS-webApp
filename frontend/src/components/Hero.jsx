import { BlurText } from './react-bits/BlurText.jsx';

export function Hero() {
  return (
    <section className="pt-10 pb-8 text-center max-w-2xl mx-auto">
      <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-stone-900 leading-tight">
        <BlurText
          text="From documents to structured data."
          className="justify-center"
        />
      </h1>
      <p className="mt-3 text-base text-stone-600 leading-relaxed">
        Extract, organize, and understand information from images and PDF
        documents with our intelligent OCR engine.
      </p>
    </section>
  );
}
