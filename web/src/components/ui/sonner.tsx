import { IconCircleCheck, IconCircleInfo, IconCircleX, IconExclamationTriangle, IconLoadingCircle } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { Toaster as Sonner, type ToasterProps } from "sonner"

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      position="bottom-center"
      closeButton
      // Above the bottom tab bar / chat composer.
      offset={{ bottom: "calc(max(36px, env(safe-area-inset-bottom)) + 64px)" }}
      mobileOffset={{ bottom: "calc(max(36px, env(safe-area-inset-bottom)) + 64px)", left: "16px", right: "16px" }}
      toastOptions={{
        classNames: {
          toast: "rounded-[14px]! pr-11! font-sans! text-sm! shadow-[0_8px_24px_rgb(0_0_0/0.5)]!",
          error: "border-destructive/60! bg-(--toast-error)! text-foreground!",
          closeButton: "top-1/2! right-2! left-auto! size-8! -translate-y-1/2! transform-none! border-0! bg-transparent! text-muted-foreground! hover:text-foreground! [&_svg]:size-4!",
        },
      }}
      icons={{
        success: <IconCircleCheck className="size-4" />,
        info: <IconCircleInfo className="size-4" />,
        warning: <IconExclamationTriangle className="size-4" />,
        error: <IconCircleX className="size-4" />,
        loading: <IconLoadingCircle className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--composer)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "14px",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
