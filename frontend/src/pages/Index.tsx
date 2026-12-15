import { SplineScene } from "@/components/ui/splite";
import { Spotlight } from "@/components/ui/spotlight";
import { Button } from "@/components/ui/button";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Sparkles } from "lucide-react";

const Index = () => {
  const navigate = useNavigate();

  return (
    <div className="w-full min-h-[100dvh] bg-black/[0.96] relative overflow-x-hidden">
      <Spotlight
        className="-top-40 left-0 md:left-60 md:-top-20"
        fill="white"
      />
      
      <div className="flex flex-col lg:flex-row min-h-[100dvh] lg:h-[100dvh]">
        {/* Left content */}
        <div className="flex-1 px-5 pt-[max(2.5rem,env(safe-area-inset-top))] pb-8 sm:p-10 md:p-16 relative z-10 flex flex-col justify-center">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2.5 mb-4 sm:mb-8">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 flex-shrink-0" />
              <span className="text-cyan-400 text-xs sm:text-sm font-semibold tracking-wide">AI-Powered Healthcare</span>
            </div>
            
            <h1 className="text-4xl sm:text-6xl md:text-8xl font-extrabold bg-clip-text text-transparent bg-gradient-to-br from-white via-neutral-100 to-neutral-400 mb-4 sm:mb-8 leading-tight text-balance">
              AI Doctor
            </h1>
            
            <p className="text-base sm:text-xl md:text-2xl text-neutral-200 mb-7 sm:mb-10 max-w-xl leading-relaxed font-light">
              Experience the future of healthcare with our intelligent AI assistant. 
              Get instant medical insights, personalized health advice, and 24/7 support 
              powered by advanced artificial intelligence.
            </p>

            <div className="flex flex-col sm:flex-row flex-wrap gap-3.5 sm:gap-4">
              <Button
                size="lg"
                onClick={() => navigate("/chat")}
                className="w-full sm:w-auto min-h-[54px] bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-600 hover:to-blue-700 active:scale-[0.98] text-white font-bold px-7 py-4 rounded-xl shadow-lg hover:shadow-cyan-500/25 transition-all duration-200 whitespace-nowrap"
              >
                Start Free — No Sign-Up
                <ArrowRight className="ml-2.5 h-5 w-5 flex-shrink-0" />
              </Button>

              <Button
                size="lg"
                variant="outline"
                onClick={() => navigate("/scanner")}
                className="w-full sm:w-auto min-h-[54px] border-emerald-500/60 text-emerald-300 hover:bg-emerald-950/60 hover:text-emerald-200 hover:border-emerald-400 active:scale-[0.98] font-semibold px-6 py-4 rounded-xl transition-all duration-200 whitespace-nowrap"
              >
                Scan Medicine Strip
              </Button>
              
              <Button
                size="lg"
                variant="outline"
                onClick={() => navigate("/arena")}
                className="w-full sm:w-auto min-h-[54px] border-neutral-600 text-cyan-400 hover:bg-neutral-800 hover:text-cyan-300 hover:border-neutral-500 active:scale-[0.98] font-semibold px-6 py-4 rounded-xl transition-all duration-200 whitespace-nowrap"
              >
                Model Arena (In Dev)
              </Button>
            </div>
          </div>
        </div>

        {/* Right content - 3D Scene (pointer-events-none on mobile so vertical scroll stays smooth) */}
        <div className="flex-1 relative min-h-[280px] sm:min-h-[380px] lg:min-h-0 pointer-events-none lg:pointer-events-auto pb-safe lg:pb-0">
          <SplineScene 
            scene="https://prod.spline.design/kZDDjO5HuC9GJUM2/scene.splinecode"
            className="w-full h-full"
          />
        </div>
      </div>
    </div>
  );
};

export default Index;
