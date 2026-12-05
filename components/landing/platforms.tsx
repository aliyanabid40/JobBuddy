import Image from "next/image";
import { SUPPORTED_PLATFORMS } from "@/lib/jobs/platform-logos";
import { Container, Reveal } from "@/components/landing/shared";

export function Platforms() {
  return (
    <section className="border-b border-border bg-background py-14 sm:py-16">
      <Container>
        <Reveal className="flex flex-col items-center gap-8">
          <p className="text-center text-sm font-medium text-muted-foreground">
            Applies on the job boards and ATS platforms you already use
          </p>
          <ul className="flex flex-wrap items-center justify-center gap-3 sm:gap-4">
            {SUPPORTED_PLATFORMS.map((platform) => (
              <li
                key={platform.id}
                className="flex h-16 w-40 items-center justify-center rounded-2xl border border-border bg-white px-6 shadow-sm"
              >
                <Image
                  src={platform.logo}
                  alt={`${platform.name} logo`}
                  width={140}
                  height={platform.height}
                  style={{ height: platform.height, width: "auto" }}
                  className="object-contain"
                />
              </li>
            ))}
          </ul>
        </Reveal>
      </Container>
    </section>
  );
}
